import JSZip from 'jszip';
import { PDFDocument } from 'pdf-lib';
import * as XLSX from 'xlsx';
import exifr from 'exifr';
import { detectMagicBytes, estimateEntropy, formatBytes } from './codec';
import type {
  ArchiveExtractedContent,
  AudioExtractedContent,
  DocumentExtractedContent,
  DocumentTable,
  FileCategory,
  ImageExtractedContent,
  LayerBDetails,
  UnknownExtractedContent,
  VaultLayerB,
  VideoExtractedContent,
} from '../types/vault';

function makeHexDump(bytes: Uint8Array, maxBytes = 256): string {
  const len = Math.min(bytes.length, maxBytes);
  const lines: string[] = [];
  for (let offset = 0; offset < len; offset += 16) {
    const slice = bytes.subarray(offset, Math.min(offset + 16, len));
    const addr = offset.toString(16).padStart(6, '0');
    const hexParts = Array.from(slice).map((b) => b.toString(16).padStart(2, '0'));
    while (hexParts.length < 16) hexParts.push('  ');
    const ascii = Array.from(slice)
      .map((b) => (b >= 32 && b <= 126 ? String.fromCharCode(b) : '.'))
      .join('');
    lines.push(`${addr}  ${hexParts.slice(0, 8).join(' ')}  ${hexParts.slice(8).join(' ')}  |${ascii}|`);
  }
  return lines.join('\n');
}

function extractAsciiStrings(bytes: Uint8Array, minLen = 5, maxStrings = 36): string[] {
  const scanLen = Math.min(bytes.length, 65536);
  const found: string[] = [];
  let current = '';
  for (let i = 0; i < scanLen; i += 1) {
    const b = bytes[i];
    if (b >= 32 && b <= 126) {
      current += String.fromCharCode(b);
    } else {
      if (current.length >= minLen) {
        const trimmed = current.trim();
        if (trimmed.length >= minLen && !found.includes(trimmed)) {
          found.push(trimmed.slice(0, 120));
          if (found.length >= maxStrings) break;
        }
      }
      current = '';
    }
  }
  if (current.length >= minLen && found.length < maxStrings) {
    const trimmed = current.trim();
    if (trimmed.length >= minLen && !found.includes(trimmed)) {
      found.push(trimmed.slice(0, 120));
    }
  }
  return found;
}

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function extractDominantColors(img: HTMLImageElement, count = 5): Array<{ hex: string; percentage: number }> {
  const canvas = document.createElement('canvas');
  const maxSide = 64;
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
  const h = Math.max(1, Math.round((img.naturalHeight || 1) * scale));
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];
  ctx.drawImage(img, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const buckets = new Map<string, number>();
  let total = 0;

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = Math.min(255, Math.round(data[i] / 24) * 24);
    const g = Math.min(255, Math.round(data[i + 1] / 24) * 24);
    const b = Math.min(255, Math.round(data[i + 2] / 24) * 24);
    const key = `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
    buckets.set(key, (buckets.get(key) || 0) + 1);
    total += 1;
  }
  if (total === 0) return [];
  return Array.from(buckets.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([hex, n]) => ({
      hex: hex.toUpperCase(),
      percentage: Math.round((n / total) * 1000) / 10,
    }));
}

async function extractImage(bytes: Uint8Array, mimeType: string, filename: string): Promise<{ summary: string; details: ImageExtractedContent }> {
  const details: ImageExtractedContent = { source: 'local' };

  try {
    const rawExif = await exifr.parse(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      { tiff: true, exif: true, gps: true, icc: true },
    );
    if (rawExif && typeof rawExif === 'object') {
      const cleaned: Record<string, string | number | boolean> = {};
      for (const [k, v] of Object.entries(rawExif)) {
        if (v === null || v === undefined) continue;
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          cleaned[k] = v;
        } else if (v instanceof Date) {
          cleaned[k] = v.toISOString();
        }
      }
      if (Object.keys(cleaned).length > 0) {
        details.exif = cleaned;
        if (typeof cleaned.ColorSpace === 'number') {
          details.colorProfile = cleaned.ColorSpace === 1 ? 'sRGB' : cleaned.ColorSpace === 65535 ? 'Wide Gamut / Uncalibrated' : `ICC #${cleaned.ColorSpace}`;
        } else if (typeof cleaned.ProfileDescription === 'string') {
          details.colorProfile = cleaned.ProfileDescription;
        }
      }
    }
  } catch {
    // Non-EXIF images continue cleanly
  }

  if (typeof document !== 'undefined' && typeof Image !== 'undefined') {
    const blob = new Blob(
      [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
      { type: mimeType },
    );
    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Image decode failed'));
        el.src = url;
      });
      const div = gcd(img.naturalWidth, img.naturalHeight);
      details.dimensions = {
        width: img.naturalWidth,
        height: img.naturalHeight,
        aspectRatio: `${Math.round(img.naturalWidth / div)}:${Math.round(img.naturalHeight / div)}`,
      };
      if (!details.colorProfile) {
        details.colorProfile = mimeType === 'image/svg+xml' ? 'Vector sRGB' : 'sRGB (inferred)';
      }
      const colors = extractDominantColors(img, 5);
      if (colors.length > 0) details.dominantColors = colors;
    } catch {
      // Unrenderable image formats still archive losslessly
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  if (mimeType === 'image/svg+xml' || filename.toLowerCase().endsWith('.svg')) {
    const svgText = new TextDecoder().decode(bytes);
    const textMatches = Array.from(svgText.matchAll(/<text[^>]*>([\s\S]*?)<\/text>/gi)).map((m) =>
      m[1].replace(/<[^>]+>/g, '').trim(),
    );
    if (textMatches.filter(Boolean).length > 0) {
      details.ocrText = textMatches.filter(Boolean).join('\n');
    }
  }

  const dimLabel = details.dimensions ? `${details.dimensions.width}×${details.dimensions.height} px` : 'image';
  const paletteCount = details.dominantColors?.length || 0;
  return {
    summary: `${dimLabel} (${details.colorProfile || mimeType})${paletteCount ? `, ${paletteCount} dominant colors` : ''}${details.exif ? `, ${Object.keys(details.exif).length} EXIF fields` : ''}.`,
    details,
  };
}

async function extractVideo(bytes: Uint8Array, mimeType: string, filename: string): Promise<{ summary: string; details: VideoExtractedContent }> {
  const magic = detectMagicBytes(bytes);
  const details: VideoExtractedContent = {
    container: magic.signature,
    codec: mimeType.includes('webm') ? 'VP8/VP9/Opus (container)' : 'H.264/AAC (ISOBMFF)',
    source: 'local',
    metadata: { filename, size: formatBytes(bytes.length), mimeType },
  };

  if (typeof document !== 'undefined') {
    const blob = new Blob(
      [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
      { type: mimeType },
    );
    const url = URL.createObjectURL(blob);
    try {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error('timeout')), 3500);
        video.onloadedmetadata = () => {
          window.clearTimeout(timer);
          resolve();
        };
        video.onerror = () => {
          window.clearTimeout(timer);
          reject(new Error('decode error'));
        };
        video.src = url;
      });
      if (Number.isFinite(video.duration)) {
        details.durationSeconds = Math.round(video.duration * 100) / 100;
        if (video.duration > 0) {
          details.bitrateKbps = Math.round((bytes.length * 8) / video.duration / 1000);
        }
      }
      if (video.videoWidth && video.videoHeight) {
        details.resolution = { width: video.videoWidth, height: video.videoHeight };
      }
    } catch {
      // Fallback to container magic metadata only
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  const resLabel = details.resolution ? `${details.resolution.width}×${details.resolution.height}` : 'video stream';
  const durLabel = details.durationSeconds ? `${details.durationSeconds}s` : 'duration unavailable';
  return {
    summary: `${magic.signature} · ${resLabel} · ${durLabel}${details.bitrateKbps ? ` · ~${details.bitrateKbps} kbps` : ''}.`,
    details,
  };
}

function parseId3Tags(bytes: Uint8Array): Record<string, string> {
  const tags: Record<string, string> = {};
  if (bytes.length > 10 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    tags.id3Version = `v2.${bytes[3]}.${bytes[4]}`;
    const strings = extractAsciiStrings(bytes.subarray(0, Math.min(bytes.length, 4096)), 3, 12);
    if (strings.length > 0) tags.headerStrings = strings.join(' | ');
  }
  return tags;
}

async function extractAudio(bytes: Uint8Array, mimeType: string): Promise<{ summary: string; details: AudioExtractedContent }> {
  const details: AudioExtractedContent = { source: 'local' };
  const tags = parseId3Tags(bytes);
  if (Object.keys(tags).length > 0) details.tags = tags;

  if (typeof window !== 'undefined' && 'AudioContext' in window) {
    try {
      const ctx = new AudioContext();
      const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const decoded = await ctx.decodeAudioData(copy.slice(0));
      details.durationSeconds = Math.round(decoded.duration * 100) / 100;
      details.sampleRate = decoded.sampleRate;
      details.channels = decoded.numberOfChannels;
      if (decoded.duration > 0) {
        details.bitrateKbps = Math.round((bytes.length * 8) / decoded.duration / 1000);
      }
      await ctx.close();
    } catch {
      // Codec unsupported by browser decoder; archive remains lossless
    }
  }

  const chLabel = details.channels === 1 ? 'Mono' : details.channels === 2 ? 'Stereo' : details.channels ? `${details.channels} ch` : '';
  return {
    summary: `Audio (${mimeType})${details.durationSeconds ? ` · ${details.durationSeconds}s` : ''}${details.sampleRate ? ` · ${(details.sampleRate / 1000).toFixed(1)} kHz` : ''}${chLabel ? ` · ${chLabel}` : ''}.`,
    details,
  };
}

function decodeXmlEntities(xml: string): string {
  return xml
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function extractPdf(bytes: Uint8Array): Promise<{ summary: string; details: DocumentExtractedContent }> {
  const details: DocumentExtractedContent = { source: 'local' };
  try {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const pages = doc.getPages();
    details.pageCount = pages.length;
    if (pages.length > 0) {
      const { width, height } = pages[0].getSize();
      details.pageSize = { width: Math.round(width), height: Math.round(height), unit: 'pt' };
    }
    const props: Record<string, string | number> = {};
    if (doc.getTitle()) props.title = doc.getTitle()!;
    if (doc.getAuthor()) props.author = doc.getAuthor()!;
    if (doc.getSubject()) props.subject = doc.getSubject()!;
    if (doc.getCreator()) props.creator = doc.getCreator()!;
    if (doc.getProducer()) props.producer = doc.getProducer()!;
    if (Object.keys(props).length > 0) details.properties = props;
  } catch {
    // Password-protected or non-standard PDF
  }

  const latin = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(bytes.length, 400_000)));
  const fonts = Array.from(new Set(Array.from(latin.matchAll(/\/BaseFont\s*\/([A-Za-z0-9+\-]+)/g)).map((m) => m[1]))).slice(0, 12);
  if (fonts.length > 0) details.fonts = fonts;

  const links = Array.from(new Set(Array.from(latin.matchAll(/https?:\/\/[^\s)><"]+/g)).map((m) => m[0]))).slice(0, 20);
  if (links.length > 0) details.hyperlinks = links;

  const textChunks = Array.from(latin.matchAll(/\(([^()\\]{3,160})\)\s*Tj/g)).map((m) => m[1].trim()).filter(Boolean);
  if (textChunks.length > 0) details.text = textChunks.join('\n');

  return {
    summary: `PDF document · ${details.pageCount ?? '?'} page(s)${details.pageSize ? ` (${details.pageSize.width}×${details.pageSize.height} pt)` : ''}${details.fonts?.length ? ` · ${details.fonts.length} font(s)` : ''}.`,
    details,
  };
}

async function extractDocx(bytes: Uint8Array): Promise<{ summary: string; details: DocumentExtractedContent }> {
  const details: DocumentExtractedContent = { source: 'local' };
  try {
    const zip = await JSZip.loadAsync(bytes);
    const coreFile = zip.file('docProps/core.xml');
    if (coreFile) {
      const coreXml = await coreFile.async('text');
      const props: Record<string, string | number> = {};
      const t = coreXml.match(/<dc:title>([^<]+)<\/dc:title>/);
      const c = coreXml.match(/<dc:creator>([^<]+)<\/dc:creator>/);
      const d = coreXml.match(/<dcterms:modified[^>]*>([^<]+)<\/dcterms:modified>/);
      if (t) props.title = decodeXmlEntities(t[1]);
      if (c) props.author = decodeXmlEntities(c[1]);
      if (d) props.modified = d[1];
      if (Object.keys(props).length > 0) details.properties = props;
    }

    const docFile = zip.file('word/document.xml');
    if (docFile) {
      const docXml = await docFile.async('text');
      const paragraphs = Array.from(docXml.matchAll(/<w:p[\s>][\s\S]*?<\/w:p>/g))
        .map((m) => {
          const isHeading = /<w:pStyle\s+w:val="Heading/i.test(m[0]);
          const text = Array.from(m[0].matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)).map((t) => decodeXmlEntities(t[1])).join('');
          return { isHeading, text: text.trim() };
        })
        .filter((p) => p.text.length > 0);
      details.headings = paragraphs.filter((p) => p.isHeading).map((p) => p.text);
      details.text = paragraphs.map((p) => p.text).join('\n');

      const tables: DocumentTable[] = [];
      const tblMatches = Array.from(docXml.matchAll(/<w:tbl[\s>][\s\S]*?<\/w:tbl>/g));
      tblMatches.forEach((tm, idx) => {
        const rowXmls = Array.from(tm[0].matchAll(/<w:tr[\s>][\s\S]*?<\/w:tr>/g));
        const rows = rowXmls.map((rm) =>
          Array.from(rm[0].matchAll(/<w:tc[\s>][\s\S]*?<\/w:tc>/g)).map((cm) =>
            Array.from(cm[0].matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)).map((t) => decodeXmlEntities(t[1])).join(' ').trim(),
          ),
        );
        if (rows.length > 0) {
          tables.push({ sheetOrTitle: `Table ${idx + 1}`, headers: rows[0], rows: rows.slice(1) });
        }
      });
      if (tables.length > 0) details.tables = tables;
    }

    const commentsFile = zip.file('word/comments.xml');
    if (commentsFile) {
      const cXml = await commentsFile.async('text');
      const comments = Array.from(cXml.matchAll(/<w:comment[\s>][\s\S]*?<\/w:comment>/g))
        .map((cm) => Array.from(cm[0].matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)).map((t) => decodeXmlEntities(t[1])).join(' ').trim())
        .filter(Boolean);
      if (comments.length > 0) details.comments = comments;
    }

    const relsFile = zip.file('word/_rels/document.xml.rels');
    if (relsFile) {
      const relsXml = await relsFile.async('text');
      const links = Array.from(new Set(Array.from(relsXml.matchAll(/Target="(https?:\/\/[^"]+)"/g)).map((m) => m[1])));
      if (links.length > 0) details.hyperlinks = links;
    }

    const media = Object.keys(zip.files).filter((k) => k.startsWith('word/media/'));
    if (media.length > 0) details.embeddedImages = media.map((name) => ({ name }));
  } catch {
    details.text = extractAsciiStrings(bytes).join('\n');
  }

  return {
    summary: `Word document · ${details.text ? `${details.text.split(/\s+/).length} words` : 'binary archived'}${details.tables?.length ? ` · ${details.tables.length} table(s)` : ''}${details.embeddedImages?.length ? ` · ${details.embeddedImages.length} image(s)` : ''}.`,
    details,
  };
}

async function extractPptx(bytes: Uint8Array): Promise<{ summary: string; details: DocumentExtractedContent }> {
  const details: DocumentExtractedContent = { source: 'local' };
  try {
    const zip = await JSZip.loadAsync(bytes);
    const slideKeys = Object.keys(zip.files)
      .filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k))
      .sort((a, b) => Number(a.match(/\d+/)?.[0] || 0) - Number(b.match(/\d+/)?.[0] || 0));
    details.slideCount = slideKeys.length;
    const allSlides: string[] = [];
    const headings: string[] = [];
    for (const key of slideKeys) {
      const xml = await zip.file(key)!.async('text');
      const texts = Array.from(xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)).map((m) => decodeXmlEntities(m[1])).filter(Boolean);
      if (texts.length > 0) {
        headings.push(texts[0]);
        allSlides.push(`--- Slide ${key.match(/\d+/)?.[0]} ---\n${texts.join('\n')}`);
      }
    }
    if (headings.length > 0) details.headings = headings;
    if (allSlides.length > 0) details.text = allSlides.join('\n\n');
    const media = Object.keys(zip.files).filter((k) => k.startsWith('ppt/media/'));
    if (media.length > 0) details.embeddedImages = media.map((name) => ({ name }));
  } catch {
    details.text = extractAsciiStrings(bytes).join('\n');
  }
  return {
    summary: `Presentation · ${details.slideCount ?? 0} slide(s)${details.embeddedImages?.length ? ` · ${details.embeddedImages.length} media asset(s)` : ''}.`,
    details,
  };
}

function extractSpreadsheet(bytes: Uint8Array, filename: string): { summary: string; details: DocumentExtractedContent } {
  const details: DocumentExtractedContent = { source: 'local' };
  try {
    const wb = XLSX.read(bytes, { type: 'array' });
    details.sheetNames = wb.SheetNames;
    const tables: DocumentTable[] = [];
    const textLines: string[] = [];

    for (const name of wb.SheetNames.slice(0, 8)) {
      const ws = wb.Sheets[name];
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
      if (matrix.length === 0) continue;
      const headers = (matrix[0] || []).map((v) => String(v ?? ''));
      const rows = matrix.slice(1, 51).map((r) => (r || []).map((v) => String(v ?? '')));
      tables.push({ sheetOrTitle: name, headers, rows });
      textLines.push(`Sheet: ${name}\n${headers.join(' | ')}\n${rows.slice(0, 15).map((r) => r.join(' | ')).join('\n')}`);
    }
    if (tables.length > 0) details.tables = tables;
    if (textLines.length > 0) details.text = textLines.join('\n\n');
    if (wb.Props) {
      const props: Record<string, string | number> = {};
      if (wb.Props.Title) props.title = wb.Props.Title;
      if (wb.Props.Author) props.author = wb.Props.Author;
      if (Object.keys(props).length > 0) details.properties = props;
    }
  } catch {
    details.text = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 32000)));
  }

  return {
    summary: `Spreadsheet (${filename}) · ${details.sheetNames?.length ?? 1} sheet(s)${details.tables?.[0] ? ` · ${details.tables[0].rows.length} row(s)` : ''}.`,
    details,
  };
}

function extractText(bytes: Uint8Array, filename: string): { summary: string; details: DocumentExtractedContent } {
  const fullText = new TextDecoder().decode(bytes);
  const lines = fullText.split(/\r?\n/);
  const words = fullText.trim() ? fullText.trim().split(/\s+/).length : 0;
  const headings = lines
    .filter((l) => /^#{1,4}\s+/.test(l))
    .map((l) => l.replace(/^#+\s+/, '').trim())
    .slice(0, 20);
  const hyperlinks = Array.from(new Set(fullText.match(/https?:\/\/[^\s)>\]"]+/g) || [])).slice(0, 20);
  const details: DocumentExtractedContent = {
    source: 'local',
    text: fullText.length > 100_000 ? fullText.slice(0, 100_000) + '\n…[truncated in Layer B preview; Layer A is lossless]' : fullText,
    properties: { filename, lines: lines.length, words, characters: fullText.length },
    ...(headings.length > 0 ? { headings } : {}),
    ...(hyperlinks.length > 0 ? { hyperlinks } : {}),
  };
  return {
    summary: `Text file · ${lines.length} line(s) · ${words} word(s) · ${formatBytes(bytes.length)}.`,
    details,
  };
}

async function extractArchive(bytes: Uint8Array): Promise<{ summary: string; details: ArchiveExtractedContent }> {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const entries = Object.values(zip.files).slice(0, 100).map((f) => ({
      name: f.name,
      sizeBytes: (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0,
      compressedBytes: (f as unknown as { _data?: { compressedSize?: number } })._data?.compressedSize ?? 0,
      isDirectory: f.dir,
    }));
    return {
      summary: `Archive containing ${Object.keys(zip.files).length} item(s).`,
      details: {
        entryCount: Object.keys(zip.files).length,
        entries,
        summary: `Inspected ${entries.length} of ${Object.keys(zip.files).length} archive entries locally.`,
        source: 'local',
      },
    };
  } catch {
    const magic = detectMagicBytes(bytes);
    return {
      summary: `${magic.signature} · ${formatBytes(bytes.length)} compressed container.`,
      details: {
        entryCount: 0,
        entries: [],
        summary: `Binary archive (${magic.signature}); full byte payload stored in Layer A.`,
        source: 'local',
      },
    };
  }
}

function extractUnknown(bytes: Uint8Array): { summary: string; details: UnknownExtractedContent } {
  const magic = detectMagicBytes(bytes);
  const entropy = estimateEntropy(bytes);
  const strings = extractAsciiStrings(bytes);
  const details: UnknownExtractedContent = {
    magicBytesHex: magic.hex,
    detectedSignature: magic.signature,
    hexPreview: makeHexDump(bytes, 256),
    extractableStrings: strings,
    entropyEstimate: entropy,
    source: 'local',
  };
  return {
    summary: `${magic.signature} · entropy ${entropy} bits/byte · ${strings.length} extractable string(s).`,
    details,
  };
}

/** Run local, privacy-first Layer B extraction for any file category. */
export async function extractLayerB(
  bytes: Uint8Array,
  filename: string,
  mimeType: string,
  category: FileCategory,
): Promise<VaultLayerB> {
  let result: { summary: string; details: LayerBDetails };

  switch (category) {
    case 'image':
      result = await extractImage(bytes, mimeType, filename);
      break;
    case 'video':
      result = await extractVideo(bytes, mimeType, filename);
      break;
    case 'audio':
      result = await extractAudio(bytes, mimeType);
      break;
    case 'pdf':
      result = await extractPdf(bytes);
      break;
    case 'docx':
      result = await extractDocx(bytes);
      break;
    case 'pptx':
      result = await extractPptx(bytes);
      break;
    case 'xlsx':
      result = extractSpreadsheet(bytes, filename);
      break;
    case 'text':
      result = extractText(bytes, filename);
      break;
    case 'archive':
      result = await extractArchive(bytes);
      break;
    default:
      result = extractUnknown(bytes);
  }

  return {
    type: 'extracted-content',
    category,
    summary: result.summary,
    extractedAt: new Date().toISOString(),
    aiEnhanced: false,
    details: result.details,
  };
}
