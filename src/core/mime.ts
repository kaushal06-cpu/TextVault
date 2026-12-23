import type { FileCategory } from '../types/vault';

export type FormatTypeLabel =
  | 'image'
  | 'vector'
  | 'video'
  | 'audio'
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'markup'
  | 'code'
  | 'data'
  | 'subtitles'
  | 'text'
  | 'archive'
  | 'binary';

export interface ExtensionEntry {
  ext: string;
  mime: string;
  category: FileCategory;
  formatType: FormatTypeLabel;
  label: string;
  isText: boolean;
}

export const EXTENSION_CATALOG: ExtensionEntry[] = [
  // Images
  { ext: 'png', mime: 'image/png', category: 'image', formatType: 'image', label: 'PNG Image', isText: false },
  { ext: 'jpg', mime: 'image/jpeg', category: 'image', formatType: 'image', label: 'JPEG Image', isText: false },
  { ext: 'jpeg', mime: 'image/jpeg', category: 'image', formatType: 'image', label: 'JPEG Image', isText: false },
  { ext: 'webp', mime: 'image/webp', category: 'image', formatType: 'image', label: 'WebP Image', isText: false },
  { ext: 'gif', mime: 'image/gif', category: 'image', formatType: 'image', label: 'GIF Image', isText: false },
  { ext: 'svg', mime: 'image/svg+xml', category: 'image', formatType: 'vector', label: 'SVG Vector Image', isText: true },
  { ext: 'bmp', mime: 'image/bmp', category: 'image', formatType: 'image', label: 'BMP Image', isText: false },
  { ext: 'ico', mime: 'image/x-icon', category: 'image', formatType: 'image', label: 'ICO Icon', isText: false },
  { ext: 'tiff', mime: 'image/tiff', category: 'image', formatType: 'image', label: 'TIFF Image', isText: false },
  { ext: 'avif', mime: 'image/avif', category: 'image', formatType: 'image', label: 'AVIF Image', isText: false },
  { ext: 'heic', mime: 'image/heic', category: 'image', formatType: 'image', label: 'HEIC Image', isText: false },
  // Video
  { ext: 'mp4', mime: 'video/mp4', category: 'video', formatType: 'video', label: 'MP4 Video', isText: false },
  { ext: 'webm', mime: 'video/webm', category: 'video', formatType: 'video', label: 'WebM Video', isText: false },
  { ext: 'mov', mime: 'video/quicktime', category: 'video', formatType: 'video', label: 'QuickTime Video', isText: false },
  { ext: 'm4v', mime: 'video/x-m4v', category: 'video', formatType: 'video', label: 'M4V Video', isText: false },
  { ext: 'mkv', mime: 'video/x-matroska', category: 'video', formatType: 'video', label: 'MKV Video', isText: false },
  { ext: 'avi', mime: 'video/x-msvideo', category: 'video', formatType: 'video', label: 'AVI Video', isText: false },
  { ext: '3gp', mime: 'video/3gpp', category: 'video', formatType: 'video', label: '3GPP Video', isText: false },
  { ext: 'ogv', mime: 'video/ogg', category: 'video', formatType: 'video', label: 'Ogg Video', isText: false },
  // Audio
  { ext: 'mp3', mime: 'audio/mpeg', category: 'audio', formatType: 'audio', label: 'MP3 Audio', isText: false },
  { ext: 'wav', mime: 'audio/wav', category: 'audio', formatType: 'audio', label: 'WAV Audio', isText: false },
  { ext: 'ogg', mime: 'audio/ogg', category: 'audio', formatType: 'audio', label: 'Ogg Audio', isText: false },
  { ext: 'opus', mime: 'audio/opus', category: 'audio', formatType: 'audio', label: 'Opus Audio', isText: false },
  { ext: 'flac', mime: 'audio/flac', category: 'audio', formatType: 'audio', label: 'FLAC Audio', isText: false },
  { ext: 'm4a', mime: 'audio/mp4', category: 'audio', formatType: 'audio', label: 'M4A Audio', isText: false },
  { ext: 'aac', mime: 'audio/aac', category: 'audio', formatType: 'audio', label: 'AAC Audio', isText: false },
  // Documents & Office
  { ext: 'pdf', mime: 'application/pdf', category: 'pdf', formatType: 'document', label: 'PDF Document', isText: false },
  {
    ext: 'docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    category: 'docx',
    formatType: 'document',
    label: 'Word Document',
    isText: false,
  },
  {
    ext: 'xlsx',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    category: 'xlsx',
    formatType: 'spreadsheet',
    label: 'Excel Spreadsheet',
    isText: false,
  },
  {
    ext: 'pptx',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    category: 'pptx',
    formatType: 'presentation',
    label: 'PowerPoint Deck',
    isText: false,
  },
  // Web & Markup
  { ext: 'html', mime: 'text/html', category: 'text', formatType: 'markup', label: 'HTML Document', isText: true },
  { ext: 'htm', mime: 'text/html', category: 'text', formatType: 'markup', label: 'HTML Document', isText: true },
  { ext: 'xml', mime: 'application/xml', category: 'text', formatType: 'markup', label: 'XML Document', isText: true },
  { ext: 'css', mime: 'text/css', category: 'text', formatType: 'code', label: 'CSS Stylesheet', isText: true },
  { ext: 'vue', mime: 'text/plain', category: 'text', formatType: 'code', label: 'Vue SFC', isText: true },
  // Code & Scripts
  { ext: 'js', mime: 'text/javascript', category: 'text', formatType: 'code', label: 'JavaScript', isText: true },
  { ext: 'mjs', mime: 'text/javascript', category: 'text', formatType: 'code', label: 'JavaScript Module', isText: true },
  { ext: 'ts', mime: 'text/typescript', category: 'text', formatType: 'code', label: 'TypeScript', isText: true },
  { ext: 'tsx', mime: 'text/tsx', category: 'text', formatType: 'code', label: 'TypeScript JSX', isText: true },
  { ext: 'jsx', mime: 'text/jsx', category: 'text', formatType: 'code', label: 'JavaScript JSX', isText: true },
  { ext: 'py', mime: 'text/x-python', category: 'text', formatType: 'code', label: 'Python Script', isText: true },
  { ext: 'rs', mime: 'text/x-rust', category: 'text', formatType: 'code', label: 'Rust Source', isText: true },
  { ext: 'go', mime: 'text/x-go', category: 'text', formatType: 'code', label: 'Go Source', isText: true },
  { ext: 'java', mime: 'text/x-java-source', category: 'text', formatType: 'code', label: 'Java Source', isText: true },
  { ext: 'cs', mime: 'text/x-csharp', category: 'text', formatType: 'code', label: 'C# Source', isText: true },
  { ext: 'c', mime: 'text/x-c', category: 'text', formatType: 'code', label: 'C Source', isText: true },
  { ext: 'h', mime: 'text/x-c', category: 'text', formatType: 'code', label: 'C Header', isText: true },
  { ext: 'cpp', mime: 'text/x-c++src', category: 'text', formatType: 'code', label: 'C++ Source', isText: true },
  { ext: 'php', mime: 'text/x-php', category: 'text', formatType: 'code', label: 'PHP Script', isText: true },
  { ext: 'rb', mime: 'text/x-ruby', category: 'text', formatType: 'code', label: 'Ruby Script', isText: true },
  { ext: 'dart', mime: 'text/x-dart', category: 'text', formatType: 'code', label: 'Dart Source', isText: true },
  { ext: 'kt', mime: 'text/x-kotlin', category: 'text', formatType: 'code', label: 'Kotlin Source', isText: true },
  { ext: 'swift', mime: 'text/x-swift', category: 'text', formatType: 'code', label: 'Swift Source', isText: true },
  { ext: 'sql', mime: 'application/sql', category: 'text', formatType: 'code', label: 'SQL Script', isText: true },
  { ext: 'sh', mime: 'application/x-sh', category: 'text', formatType: 'code', label: 'Shell Script', isText: true },
  { ext: 'ps1', mime: 'text/plain', category: 'text', formatType: 'code', label: 'PowerShell Script', isText: true },
  // Structured Data & Config
  { ext: 'json', mime: 'application/json', category: 'text', formatType: 'data', label: 'JSON Data', isText: true },
  { ext: 'jsonl', mime: 'application/x-ndjson', category: 'text', formatType: 'data', label: 'JSON Lines', isText: true },
  { ext: 'yaml', mime: 'application/yaml', category: 'text', formatType: 'data', label: 'YAML Data', isText: true },
  { ext: 'yml', mime: 'application/yaml', category: 'text', formatType: 'data', label: 'YAML Data', isText: true },
  { ext: 'toml', mime: 'application/toml', category: 'text', formatType: 'data', label: 'TOML Config', isText: true },
  { ext: 'ini', mime: 'text/plain', category: 'text', formatType: 'data', label: 'INI Config', isText: true },
  { ext: 'csv', mime: 'text/csv', category: 'xlsx', formatType: 'spreadsheet', label: 'CSV Spreadsheet', isText: true },
  { ext: 'tsv', mime: 'text/tab-separated-values', category: 'xlsx', formatType: 'spreadsheet', label: 'TSV Spreadsheet', isText: true },
  // Text, Subtitles & Contacts
  { ext: 'md', mime: 'text/markdown', category: 'text', formatType: 'text', label: 'Markdown', isText: true },
  { ext: 'txt', mime: 'text/plain', category: 'text', formatType: 'text', label: 'Plain Text', isText: true },
  { ext: 'b64', mime: 'text/plain', category: 'text', formatType: 'data', label: 'Base64 Text', isText: true },
  { ext: 'hex', mime: 'text/plain', category: 'text', formatType: 'data', label: 'Hex Dump Text', isText: true },
  { ext: 'srt', mime: 'application/x-subrip', category: 'text', formatType: 'subtitles', label: 'SRT Subtitles', isText: true },
  { ext: 'vtt', mime: 'text/vtt', category: 'text', formatType: 'subtitles', label: 'WebVTT Subtitles', isText: true },
  { ext: 'ics', mime: 'text/calendar', category: 'text', formatType: 'data', label: 'iCalendar Event', isText: true },
  { ext: 'vcf', mime: 'text/vcard', category: 'text', formatType: 'data', label: 'vCard Contact', isText: true },
  { ext: 'tex', mime: 'application/x-tex', category: 'text', formatType: 'document', label: 'LaTeX Document', isText: true },
  // Archives & Binary
  { ext: 'zip', mime: 'application/zip', category: 'archive', formatType: 'archive', label: 'ZIP Archive', isText: false },
  { ext: 'gz', mime: 'application/gzip', category: 'archive', formatType: 'archive', label: 'GZIP Archive', isText: false },
  { ext: 'bin', mime: 'application/octet-stream', category: 'unknown', formatType: 'binary', label: 'Binary File', isText: false },
];

const BY_EXT = new Map(EXTENSION_CATALOG.map((e) => [e.ext, e]));

export function getExtensionEntry(ext: string): ExtensionEntry | undefined {
  return BY_EXT.get(ext.replace(/^\./, '').toLowerCase());
}

/** Display format type label (e.g. "video", "image", "audio", "document") for any extension or category. */
export function getFormatTypeLabel(extOrFilename: string, fallbackCategory?: FileCategory): string {
  const clean = extOrFilename.includes('.')
    ? extOrFilename.split('.').pop()!.toLowerCase()
    : extOrFilename.replace(/^\./, '').toLowerCase();
  const entry = BY_EXT.get(clean);
  if (entry) return entry.formatType;
  if (fallbackCategory === 'pdf' || fallbackCategory === 'docx') return 'document';
  if (fallbackCategory === 'xlsx') return 'spreadsheet';
  if (fallbackCategory === 'pptx') return 'presentation';
  if (fallbackCategory === 'unknown' || !fallbackCategory) return 'binary';
  return fallbackCategory;
}

/** Human-friendly select option text showing extension + format type side by side. */
export function formatExtensionLabel(entry: ExtensionEntry): string {
  return `.${entry.ext} (${entry.formatType})`;
}

export function mimeToExtension(mimeType: string): string {
  const clean = mimeType.split(';')[0].trim().toLowerCase();
  if (clean === 'image/jpeg') return 'jpg';
  if (clean === 'image/svg+xml') return 'svg';
  if (clean === 'application/x-yaml' || clean === 'text/yaml') return 'yaml';
  if (clean === 'application/x-javascript' || clean === 'application/javascript') return 'js';
  if (clean === 'application/x-subrip') return 'srt';
  const match = EXTENSION_CATALOG.find((e) => e.mime === clean);
  if (match) return match.ext;
  if (clean.startsWith('text/')) return 'txt';
  return 'bin';
}

export function isTextBasedFile(filename: string, mimeType: string): boolean {
  const lower = filename.toLowerCase();
  const dot = lower.lastIndexOf('.');
  const ext = dot >= 0 ? lower.slice(dot + 1) : '';
  if (ext && BY_EXT.get(ext)?.isText) return true;
  const cleanMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  if (cleanMime.startsWith('text/')) return true;
  return [
    'application/json',
    'application/xml',
    'application/yaml',
    'application/javascript',
    'image/svg+xml',
    'application/x-subrip',
    'application/toml',
    'application/sql',
    'application/x-sh',
  ].includes(cleanMime);
}

/** Map a fenced code block language tag (e.g. `ts`, `python`, `svg`) to extension & MIME. */
export function languageTagToFileMeta(tag: string): { ext: string; mime: string; category: FileCategory } {
  const normalized = tag.trim().toLowerCase();
  const aliasMap: Record<string, string> = {
    svg: 'svg',
    html: 'html',
    htm: 'html',
    xml: 'xml',
    css: 'css',
    javascript: 'js',
    js: 'js',
    mjs: 'mjs',
    typescript: 'ts',
    ts: 'ts',
    tsx: 'tsx',
    jsx: 'jsx',
    vue: 'vue',
    json: 'json',
    jsonl: 'jsonl',
    yaml: 'yaml',
    yml: 'yml',
    csv: 'csv',
    tsv: 'tsv',
    markdown: 'md',
    md: 'md',
    text: 'txt',
    txt: 'txt',
    plaintext: 'txt',
    srt: 'srt',
    vtt: 'vtt',
    webvtt: 'vtt',
    ics: 'ics',
    ical: 'ics',
    vcf: 'vcf',
    vcard: 'vcf',
    latex: 'tex',
    tex: 'tex',
    python: 'py',
    py: 'py',
    rust: 'rs',
    rs: 'rs',
    go: 'go',
    golang: 'go',
    java: 'java',
    csharp: 'cs',
    cs: 'cs',
    php: 'php',
    ruby: 'rb',
    rb: 'rb',
    dart: 'dart',
    kotlin: 'kt',
    kt: 'kt',
    swift: 'swift',
    sql: 'sql',
    bash: 'sh',
    sh: 'sh',
    shell: 'sh',
    zsh: 'sh',
    powershell: 'ps1',
    ps1: 'ps1',
    toml: 'toml',
    ini: 'ini',
    c: 'c',
    h: 'h',
    cpp: 'cpp',
  };
  const ext = aliasMap[normalized] || (BY_EXT.has(normalized) ? normalized : 'txt');
  const entry = getExtensionEntry(ext);
  return {
    ext,
    mime: entry?.mime || 'text/plain',
    category: entry?.category || 'text',
  };
}
