const MATRIX = [
  {
    type: 'Images (PNG, JPG, WebP, GIF, SVG)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Dimensions, aspect ratio, EXIF/ICC tags (exifr), dominant color palette, SVG text',
    layerBAi: 'OCR text, scene description, object & face counts',
    fallback: 'PDF / DOCX / Markdown',
  },
  {
    type: 'Video (MP4, MOV, WebM, MKV)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Container signature, codec hint, duration, resolution, estimated bitrate',
    layerBAi: 'Timestamped transcript & keyframe descriptions',
    fallback: 'SRT subtitle / PDF / TXT',
  },
  {
    type: 'Audio (WAV, MP3, FLAC, OGG, M4A)',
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
    type: 'Word (DOCX)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Reading-order paragraphs, headings, tables, comments, hyperlinks, embedded images, core properties',
    layerBAi: 'Summary & semantic outline',
    fallback: 'DOCX / PDF / Markdown',
  },
  {
    type: 'Spreadsheets (XLSX, XLS, CSV)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Sheet names, structured table headers & rows via SheetJS, document properties',
    layerBAi: 'Summary of spreadsheet findings',
    fallback: 'CSV / PDF / Markdown',
  },
  {
    type: 'Presentations (PPTX)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Slide count, slide headings & reading-order text, embedded media inventory',
    layerBAi: 'Summary & key takeaways',
    fallback: 'PDF / DOCX / Markdown',
  },
  {
    type: 'Archives (ZIP, GZIP, RAR, 7Z)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'ZIP directory listing with entry sizes & magic-byte container detection',
    layerBAi: 'Optional summary when extracted',
    fallback: 'Markdown / TXT manifest',
  },
  {
    type: 'Text & Code (TXT, MD, JSON, CSV)',
    layerA: 'Exact byte-for-byte gzip + Base64',
    layerBLocal: 'Full text, line/word/character counts, Markdown headings, hyperlinks',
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

export function FormatMatrixView() {
  return (
    <div className="space-y-6">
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
                  <td className="px-4 py-3 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">{row.type}</td>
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

      <p className="text-xs text-slate-500 dark:text-slate-400">
        Keyboard shortcuts: press <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono-data">Alt+1</kbd> File → Text,{' '}
        <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono-data">Alt+2</kbd> Text → File,{' '}
        <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono-data">Alt+3</kbd> History,{' '}
        <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono-data">Alt+4</kbd> Verify,{' '}
        <kbd className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 font-mono-data">Alt+5</kbd> Formats.
      </p>
    </div>
  );
}
