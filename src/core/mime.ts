import type { FileCategory } from '../types/vault';

export interface ExtensionEntry {
  ext: string;
  mime: string;
  category: FileCategory;
  label: string;
  isText: boolean;
}

export const EXTENSION_CATALOG: ExtensionEntry[] = [
  // Images
  { ext: 'png', mime: 'image/png', category: 'image', label: 'PNG Image', isText: false },
  { ext: 'jpg', mime: 'image/jpeg', category: 'image', label: 'JPEG Image', isText: false },
  { ext: 'jpeg', mime: 'image/jpeg', category: 'image', label: 'JPEG Image', isText: false },
  { ext: 'webp', mime: 'image/webp', category: 'image', label: 'WebP Image', isText: false },
  { ext: 'gif', mime: 'image/gif', category: 'image', label: 'GIF Image', isText: false },
  { ext: 'svg', mime: 'image/svg+xml', category: 'image', label: 'SVG Vector', isText: true },
  { ext: 'bmp', mime: 'image/bmp', category: 'image', label: 'BMP Image', isText: false },
  { ext: 'ico', mime: 'image/x-icon', category: 'image', label: 'ICO Icon', isText: false },
  { ext: 'tiff', mime: 'image/tiff', category: 'image', label: 'TIFF Image', isText: false },
  { ext: 'avif', mime: 'image/avif', category: 'image', label: 'AVIF Image', isText: false },
  // Video
  { ext: 'mp4', mime: 'video/mp4', category: 'video', label: 'MP4 Video', isText: false },
  { ext: 'webm', mime: 'video/webm', category: 'video', label: 'WebM Video', isText: false },
  { ext: 'mov', mime: 'video/quicktime', category: 'video', label: 'QuickTime Video', isText: false },
  { ext: 'mkv', mime: 'video/x-matroska', category: 'video', label: 'MKV Video', isText: false },
  { ext: 'avi', mime: 'video/x-msvideo', category: 'video', label: 'AVI Video', isText: false },
  // Audio
  { ext: 'mp3', mime: 'audio/mpeg', category: 'audio', label: 'MP3 Audio', isText: false },
  { ext: 'wav', mime: 'audio/wav', category: 'audio', label: 'WAV Audio', isText: false },
  { ext: 'ogg', mime: 'audio/ogg', category: 'audio', label: 'Ogg Audio', isText: false },
  { ext: 'flac', mime: 'audio/flac', category: 'audio', label: 'FLAC Audio', isText: false },
  { ext: 'm4a', mime: 'audio/mp4', category: 'audio', label: 'M4A Audio', isText: false },
  { ext: 'aac', mime: 'audio/aac', category: 'audio', label: 'AAC Audio', isText: false },
  // Documents & Office
  { ext: 'pdf', mime: 'application/pdf', category: 'pdf', label: 'PDF Document', isText: false },
  {
    ext: 'docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    category: 'docx',
    label: 'Word Document',
    isText: false,
  },
  {
    ext: 'xlsx',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    category: 'xlsx',
    label: 'Excel Spreadsheet',
    isText: false,
  },
  {
    ext: 'pptx',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    category: 'pptx',
    label: 'PowerPoint Deck',
    isText: false,
  },
  // Structured text & code
  { ext: 'html', mime: 'text/html', category: 'text', label: 'HTML Document', isText: true },
  { ext: 'xml', mime: 'application/xml', category: 'text', label: 'XML Document', isText: true },
  { ext: 'css', mime: 'text/css', category: 'text', label: 'CSS Stylesheet', isText: true },
  { ext: 'js', mime: 'text/javascript', category: 'text', label: 'JavaScript', isText: true },
  { ext: 'ts', mime: 'text/typescript', category: 'text', label: 'TypeScript', isText: true },
  { ext: 'tsx', mime: 'text/tsx', category: 'text', label: 'TypeScript JSX', isText: true },
  { ext: 'jsx', mime: 'text/jsx', category: 'text', label: 'JavaScript JSX', isText: true },
  { ext: 'json', mime: 'application/json', category: 'text', label: 'JSON Data', isText: true },
  { ext: 'yaml', mime: 'application/yaml', category: 'text', label: 'YAML Data', isText: true },
  { ext: 'yml', mime: 'application/yaml', category: 'text', label: 'YAML Data', isText: true },
  { ext: 'csv', mime: 'text/csv', category: 'xlsx', label: 'CSV Spreadsheet', isText: true },
  { ext: 'tsv', mime: 'text/tab-separated-values', category: 'xlsx', label: 'TSV Spreadsheet', isText: true },
  { ext: 'md', mime: 'text/markdown', category: 'text', label: 'Markdown', isText: true },
  { ext: 'txt', mime: 'text/plain', category: 'text', label: 'Plain Text', isText: true },
  { ext: 'srt', mime: 'application/x-subrip', category: 'text', label: 'SRT Subtitles', isText: true },
  { ext: 'vtt', mime: 'text/vtt', category: 'text', label: 'WebVTT Subtitles', isText: true },
  { ext: 'ics', mime: 'text/calendar', category: 'text', label: 'iCalendar Event', isText: true },
  { ext: 'vcf', mime: 'text/vcard', category: 'text', label: 'vCard Contact', isText: true },
  { ext: 'tex', mime: 'application/x-tex', category: 'text', label: 'LaTeX Document', isText: true },
  { ext: 'py', mime: 'text/x-python', category: 'text', label: 'Python Script', isText: true },
  { ext: 'rs', mime: 'text/x-rust', category: 'text', label: 'Rust Source', isText: true },
  { ext: 'go', mime: 'text/x-go', category: 'text', label: 'Go Source', isText: true },
  { ext: 'java', mime: 'text/x-java-source', category: 'text', label: 'Java Source', isText: true },
  { ext: 'sql', mime: 'application/sql', category: 'text', label: 'SQL Script', isText: true },
  { ext: 'sh', mime: 'application/x-sh', category: 'text', label: 'Shell Script', isText: true },
  { ext: 'toml', mime: 'application/toml', category: 'text', label: 'TOML Config', isText: true },
  { ext: 'ini', mime: 'text/plain', category: 'text', label: 'INI Config', isText: true },
  // Archives & binary
  { ext: 'zip', mime: 'application/zip', category: 'archive', label: 'ZIP Archive', isText: false },
  { ext: 'gz', mime: 'application/gzip', category: 'archive', label: 'GZIP Archive', isText: false },
  { ext: 'bin', mime: 'application/octet-stream', category: 'unknown', label: 'Binary File', isText: false },
];

const BY_EXT = new Map(EXTENSION_CATALOG.map((e) => [e.ext, e]));

export function getExtensionEntry(ext: string): ExtensionEntry | undefined {
  return BY_EXT.get(ext.replace(/^\./, '').toLowerCase());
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
    typescript: 'ts',
    ts: 'ts',
    tsx: 'tsx',
    jsx: 'jsx',
    json: 'json',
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
    sql: 'sql',
    bash: 'sh',
    sh: 'sh',
    shell: 'sh',
    zsh: 'sh',
    toml: 'toml',
    ini: 'ini',
    c: 'txt',
    cpp: 'txt',
  };
  const ext = aliasMap[normalized] || (BY_EXT.has(normalized) ? normalized : 'txt');
  const entry = getExtensionEntry(ext);
  return {
    ext,
    mime: entry?.mime || 'text/plain',
    category: entry?.category || 'text',
  };
}
