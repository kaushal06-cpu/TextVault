# TextVault

Convert any file (image, video, audio, PDF, DOCX, XLSX, PPTX, SVG, HTML, code, ZIP, or any unknown binary) into verifiable text — and restore almost any text, Data URL, Base64 string, AI JSON wrapper, or TextVault package back into a real file.

## Output & Import Modes

### File → Text
- **TextVault Package** (`JSON`, `YAML`, `Markdown`, `Plain TXT`):
  - **Layer A (Lossless Archive)**: Raw bytes compressed with gzip (when smaller), Base64-encoded, split into numbered chunks with per-chunk SHA-256 checksums and a whole-file SHA-256 seal. Optional AES-256-GCM encryption via PBKDF2-SHA256 (120,000 iterations). Runs inside a Web Worker.
  - **Layer B (Extracted Content)**: Local structured metadata & content extraction; optional opt-in server AI enrichment (`/api/ai/analyze`).
- **Native Text**: Unchanged source text for SVG, HTML, CSS, JS/TS, XML, CSV, MD, JSON, and code — paste straight back to restore byte-identically.
- **Data URL**: `data:<mime>;base64,...` ready to embed or share.
- **Raw Base64**: Portable Base64 with automatic magic-byte detection on restore.
- **SVG Wrapper**: Wraps raster images in `<svg><image href="data:..."/></svg>`. For SVG inputs, includes one-click **Minify** and **Pretty-print**.

### Text → File (Universal Importer)
Detection runs in order inside `src/core/importer.ts`:
1. Lenient TextVault packages (JSON, YAML, Markdown, TXT — tolerates code fences, BOM, smart quotes, trailing commas, prose)
2. Data URLs
3. Raw Base64 (including URL-safe / unpadded) with magic-byte sniffing
4. Raw text & code formats + fenced code-block language tags
5. Foreign AI JSON wrappers (OpenAI `b64_json` / `image_url`, Gemini `inline_data`, Claude `source.base64`, nested arrays, remote URLs with CORS guidance)
6. Mixed prose with candidate selector
7. Layer B-only JSON approximate rebuild + JSON field picker fallback

### Multi-Part QR & Share Links
- Full archives remain enabled in **Share** via automatic multi-part QR sequences (`TVi/N:...`) with Prev/Next/Auto-play slideshow and a matching **Scan parts** reassembly panel in **Text → File**.
- Packages over 200 QR parts gracefully offer **Download .txt** / **Copy text**.
- Share links use gzip + Base64URL with proper UTF-8 encoding (`encodeSharePayload` / `decodeSharePayload`).

## Folder Structure

```
public/brand/
  textvault-icon.svg          # App icon & favicon SVG
server.ts                     # Express + Vite middleware + opt-in /api/ai/analyze proxy
src/
  App.tsx                     # App shell, 3-zone top bar, dark mode, toasts, modals, shortcuts
  index.css                   # Tailwind v4 (@custom-variant dark), self-hosted fonts & tokens
  types/vault.ts              # Strict TypeScript schemas for packages & verification reports
  core/
    bytes.ts                  # Safe ArrayBuffer, downloadBlob, Base64/Base64URL, gzip share codec
    codec.ts                  # Lossless archive engine (gzip, SHA-256, AES-256-GCM, parsers)
    extractors.ts             # Local Layer B extractors (exifr, pdf-lib, JSZip, SheetJS, Web Audio)
    importer.ts               # 7-stage universal importer & JSON wrapper field picker
    mime.ts                   # 50+ extension catalog, MIME/language mapping, text-file detection
    qrParts.ts                # Multi-part QR splitter & reassembler (TVi/N:...)
    svgTools.ts               # SVG minify, pretty-print, and raster-to-SVG wrapper
    rebuild.ts                # Layer B-only fallback synthesizer (PDF, DOCX, SRT, CSV, MD, TXT)
    pipeline.ts               # Web Worker + Layer B + optional AI orchestration
    samples.ts                # Deterministic specimen generators
    historyDb.ts              # IndexedDB history storage
    codec.test.ts             # Unit tests for lossless archive engine
    textvault.test.ts         # Vitest suite (round-trips, 25+ importer cases, QR parts, SVG, share)
  workers/
    archiveWorker.ts          # Off-main-thread compression, chunking, hashing & encryption
  components/
    TextVaultLogo.tsx         # Geometric SVG logo mark, horizontal/stacked/icon/mono generators
    BrandModal.tsx            # Preview & export SVG logo variants on transparent/light/dark
    ShortcutsModal.tsx        # Keyboard shortcuts dialog
    Toast.tsx                 # Accessible toast notifications with Undo support
    FilePreview.tsx           # ErrorBoundary-wrapped preview (image, safe SVG, video, audio, PDF, table, code)
    ScanPartsPanel.tsx        # Multi-part QR reassembly UI
    QrShareModal.tsx          # Single/multi-part QR slideshow & gzip share link modal
    FileToTextTab.tsx         # Universal conversion workbench with Clear All + Undo toast
    TextToFileTab.tsx         # Universal importer, Detection card, field picker & compare view
    FileIcon.tsx              # Category-aware live file icons
    VirtualizedTextViewer.tsx # Syntax-highlighted virtualized JetBrains Mono viewer
    LayerBInspector.tsx       # Structured metadata, palette, table, and hex dump inspector
    HistoryView.tsx           # Searchable IndexedDB history with tags and favorites
    VerifySuiteView.tsx       # Live in-browser SHA-256 round-trip test suite
    FormatMatrixView.tsx      # File-type, output mode, and importer matrix
    ErrorBoundary.tsx         # React error boundary with recovery
```

## Privacy & Security

- All compression, chunking, hashing, encryption, local extraction, universal importing, and restoration run **100% locally in your browser**.
- Untrusted/user SVGs are rendered safely through sandboxed `<img>` blob URLs — never injected into the DOM.
- Optional Cloud AI enrichment is **off by default** and never sends files unless toggled on.
- Server-side `GEMINI_API_KEY` stays strictly in `server.ts` (`store: false` on every call).

## Run, Test & Format

```bash
npm install
npm run dev
npm test            # Run Vitest unit & importer suites
npm run lint        # Strict TypeScript check (tsc --noEmit)
npm run build       # Production Vite build
npm run format      # Prettier format src/
npm run format:check
```

## Keyboard Shortcuts

- `Alt+1` — File → Text
- `Alt+2` — Text → File
- `Alt+3` — History
- `Alt+4` — Verify Suite
- `Alt+5` — Format Matrix
- `Ctrl/Cmd+Shift+K` — Clear All in active tab
- `?` — Open Keyboard Shortcuts sheet
- `Esc` — Close open dialogs
