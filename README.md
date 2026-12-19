# TextVault

Convert any file (image, video, audio, PDF, DOCX, XLSX, PPTX, TXT, ZIP, or any unknown binary) into a verifiable, dual-layer text package — and restore it byte-identically back into its original format.

## Architecture

Every conversion creates one text package with two layers:

- **Layer A (Lossless Archive)**: Raw bytes compressed with gzip (when smaller), encoded as Base64, split into numbered chunks with per-chunk SHA-256 checksums and a whole-file SHA-256 seal. Supports optional AES-256-GCM encryption via PBKDF2-SHA256 (120,000 iterations). Runs inside a dedicated Web Worker so large files never block the UI.
- **Layer B (Extracted Content)**: Readable structured metadata and extracted content — computed locally in the browser by default. Optional server-side AI enrichment (`/api/ai/analyze`) runs **only** when explicitly toggled on.

Output formats: **JSON** (default), **YAML**, **Markdown**, and **Plain TXT**.

## Folder Structure

```
server.ts                     # Express + Vite middleware + opt-in /api/ai/analyze proxy
src/
  App.tsx                     # App shell, 3-zone top bar, dark mode, shortcuts, IndexedDB sync
  index.css                   # Tailwind v4 (@custom-variant dark), self-hosted fonts & tokens
  types/vault.ts              # Strict TypeScript schemas for packages & verification reports
  core/
    codec.ts                  # Pure lossless engine (gzip, Base64, SHA-256, AES-256-GCM, parsers)
    codec.test.ts             # node:test unit tests for round-trips, corruption & encryption
    extractors.ts             # Local Layer B extractors (exifr, pdf-lib, JSZip, SheetJS, Web Audio)
    rebuild.ts                # Layer B-only fallback synthesizer (PDF, DOCX, SRT, CSV, MD, TXT)
    pipeline.ts               # Web Worker + Layer B + optional AI orchestration
    samples.ts                # Deterministic specimen generators (PNG, PDF, CSV, WAV, ZIP, binary)
    historyDb.ts              # IndexedDB history storage
  workers/
    archiveWorker.ts          # Off-main-thread compression, chunking, hashing & encryption
  components/
    FileIcon.tsx              # Category-aware live file icons
    VirtualizedTextViewer.tsx # Syntax-highlighted virtualized JetBrains Mono viewer
    LayerBInspector.tsx       # Structured metadata, palette, table, and hex dump inspector
    QrShareModal.tsx          # QR code & hash-link sharing modal
    FileToTextTab.tsx         # Conversion, batch queue, progress/cancel & export workbench
    TextToFileTab.tsx         # Restore, checksum diagnostics, side-by-side compare & fallback rebuild
    HistoryView.tsx           # Searchable IndexedDB history with tags and favorites
    VerifySuiteView.tsx       # Live in-browser SHA-256 round-trip test suite
    FormatMatrixView.tsx      # File-type support matrix & keyboard shortcut reference
    ErrorBoundary.tsx         # React error boundary with recovery
```

## Privacy & Security

- All compression, chunking, hashing, encryption, local extraction, and restoration run **100% locally in your browser**.
- Optional Cloud AI enrichment is **off by default** and never sends files unless you check *Opt-in Cloud AI Layer B*.
- Server-side `GEMINI_API_KEY` stays strictly in `server.ts` (`store: false` on every call).

## Run & Test

```bash
npm install
npm run dev
```

Run unit tests for the lossless archive engine:

```bash
npx --yes tsx --test src/core/codec.test.ts
```

Build for production:

```bash
npm run build
npm run lint
```

## Keyboard Shortcuts

- `Alt+1` — File → Text
- `Alt+2` — Text → File
- `Alt+3` — History
- `Alt+4` — Verify Suite
- `Alt+5` — Format Matrix
