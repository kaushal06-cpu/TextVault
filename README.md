# TextVault

Convert any file into portable, checksum-verified text — and restore any file, text payload, Data URL, Base64 string, SVG, HTML animation, or AI wrapper back into the real file with live previews.

## Key Features

- **Lossless Encode (`File → Text`)**: Compresses raw file bytes (optional gzip), chunks them as Base64 with per-chunk and whole-file SHA-256 verification, optional AES-256-GCM encryption, and structured Layer B metadata. Exports as JSON, YAML, Markdown, plain TXT, Data URL, Raw Base64, or SVG wrapper.
- **Universal Restore (`Text → File`)**: Accepts TextVault packages, Data URLs, raw or URL-safe Base64, raw text/code/SVG/HTML fragments (including CSS/JS animations), AI JSON wrappers (OpenAI, Gemini, Claude), fenced code blocks in mixed prose, and ZIP bundles of packages. Shows a **"What did you paste?"** detection summary with confidence, SHA-256 copy controls, and extension override.
- **Live Preview Registry (`Preview / Code / Split`)**:
  - **HTML / SVG / Animations**: Renders inside a strict `<iframe sandbox="allow-scripts">` (no `allow-same-origin`, restrictive CSP, 2 MB cap) with Reload, Pause Scripts, Device Width (mobile/tablet/desktop), Fullscreen, and Open in New Tab.
  - **AI Video & Image Generation Briefs**: Explicitly states *"This is a generation brief, not a video file."* Renders a Storyboard view with scene timings, camera, hook, lighting, sound, narration, per-scene copy, and `.md`, `.srt`, `.pdf`, and `.json` exports.
  - **Markdown**: Sanitized HTML rendering via `marked` + `DOMPurify`.
  - **CSV / TSV / XLSX**: Sortable spreadsheet table preview.
  - **JSON / YAML / XML**: Collapsible tree with per-node copy buttons.
  - **Code**: Line-numbered view with copy code and copy selection.
  - **Media & PDF**: Native image (with zoom and side-by-side compare), audio, video, and PDF previews.
- **Copy Everywhere**: Accessible `<CopyButton>` with Clipboard API + `execCommand` fallback, visual check feedback, toast notification, and `aria-live` announcements.
- **Workspace Tools**:
  - Warm neutral charcoal dark mode and crisp light mode (`System / Light / Dark`).
  - Left sidebar navigation (`Encode`, `Restore`, `History`, `Diff`, `Verify`, `Formats`, `Settings`), resizable split panes, breadcrumbs, and status bar.
  - Command palette (`Ctrl/Cmd+K`), keyboard navigation (`Alt+1..7`, `?`, `Esc`), global drag-and-drop, and clipboard file/image paste.
  - History library with search, type/size/pinned filters, rename, pin, tags, bulk select/delete, and ZIP export.
  - Side-by-side Diff viewer comparing two packages or original vs. restored bytes with SHA-256 check.
  - Offline-ready PWA with install prompt (`en`, `hi`, `gu` localization).
  - Multi-part QR sharing and gzip-compressed URL-hash links.

## Architecture

- `src/core/codec.ts` — Layer A lossless compression, chunking, SHA-256, AES-256-GCM encryption, serialization, and verification.
- `src/core/importer.ts` — Universal text/payload detector (TextVault, HTML fragments, SVG, AI video briefs, AI JSON wrappers, Data URLs, Base64, mixed prose).
- `src/core/videoBrief.ts` — AI video/image generation brief parser and `.md`/`.srt`/`.pdf`/`.json` exporters.
- `src/core/zipBatch.ts` — Lazy `JSZip` batch export/import helpers.
- `src/core/browser.ts` — Clipboard fallback, safe download helper, object URL tracking, clipboard file extraction.
- `src/core/settings.ts` & `src/core/i18n.ts` — Persistent user preferences and English/Hindi/Gujarati dictionaries.
- `src/core/qrParts.ts` — Multi-part `TVi/N:` QR splitter and out-of-order reassembler.
- `src/components/FilePreview.tsx` — MIME/extension-keyed preview registry (`Preview / Code / Split`).
- `src/components/preview/` — `SandboxPreview`, `StoryboardPreview`, `MarkdownPreview`, `SortableTablePreview`, `DataTreePreview`, and `CodePreview`.

## Commands

```bash
npm run dev      # Start dev server (Express + Vite middleware on port 3000)
npm test         # Run Vitest unit test suite
npm run lint     # Type-check with tsc --noEmit (strict mode)
npm run build    # Build production bundle to dist/
```

## Optional Server-Side AI

Layer B cloud enrichment uses `GEMINI_API_KEY` configured in the server environment (proxied via `/api/ai/analyze`). No raw API key is ever requested or stored in the browser.
