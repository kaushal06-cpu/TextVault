import { base64ToBytes, bytesToBase64, isSafeHttpUrl } from './bytes';
import { detectCategory, detectMagicBytes, parsePackageText, sha256Hex } from './codec';
import { normalizeInlineDataUrls, scanHtmlAssets, type HtmlAssetScanResult } from './htmlAssets';
import { checkBinaryIntegrity, checkMarkupIntegrity, type IntegrityResult } from './integrity';
import { getExtensionEntry, languageTagToFileMeta, mimeToExtension } from './mime';
import { renderMatplotlibScript } from './matplotlibRenderer';
import { extractTopLevelSvgs } from './svgTools';
import { detectGenerationBrief, type GenerationBrief } from './videoBrief';
import { detectVideoScript, type VideoScriptInfo } from './videoScript';
import type { FileCategory, OutputFormat, VaultPackage } from '../types/vault';

export type ImportKind =
  | 'textvault-package'
  | 'layerb-only'
  | 'generation-brief'
  | 'video-script'
  | 'data-url'
  | 'raw-base64'
  | 'text-file'
  | 'json-extracted'
  | 'remote-url'
  | 'code-block';

export type ImportConfidence = 'high' | 'medium' | 'low';

export interface ImportCandidate {
  id: string;
  kind: ImportKind;
  label: string;
  sourceDetail: string;
  confidence: ImportConfidence;
  filename: string;
  extension: string;
  mimeType: string;
  category: FileCategory;
  sizeBytes: number;
  /** Raw decoded bytes when available synchronously (null for remote URL or encrypted/layerb-only). */
  bytes: Uint8Array | null;
  /** TextVault package when kind is textvault-package or layerb-only. */
  pkg?: VaultPackage;
  packageFormat?: OutputFormat | 'unknown';
  /** Remote URL when kind is remote-url. */
  remoteUrl?: string;
  /** Parsed storyboard brief when kind is generation-brief. */
  brief?: GenerationBrief;
  /** Parsed Python/Colab video script info when kind is video-script. */
  videoScript?: VideoScriptInfo;
  /** Binary/markup integrity diagnostics (truncation, missing end markers, cutoff hint). */
  integrity?: IntegrityResult;
  /** External/relative and embedded Base64 assets detected in HTML/SVG markup. */
  htmlAssets?: HtmlAssetScanResult;
}

export interface JsonFieldOption {
  path: string;
  preview: string;
  length: number;
  value: string;
}

export interface ImportDetectionResult {
  status: 'detected' | 'no-payload' | 'empty';
  candidates: ImportCandidate[];
  jsonFields: JsonFieldOption[];
  errorMessage?: string;
}

const HUGE_INPUT_THRESHOLD = 2_000_000;

function isDataUrlChar(code: number): boolean {
  // A-Z a-z 0-9 + / = _ % . , ! ~ * ' ( ) : @ & $ - ;
  return (
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    (code >= 48 && code <= 57) ||
    code === 43 || code === 47 || code === 61 || code === 95 || code === 37 ||
    code === 46 || code === 44 || code === 33 || code === 126 || code === 42 ||
    code === 39 || code === 40 || code === 41 || code === 58 || code === 64 ||
    code === 38 || code === 36 || code === 45 || code === 59
  );
}

/** Backtracking-free O(n) scanner for embedded data: URLs in arbitrary text, handling whitespace-wrapped Base64 inside quotes. */
function extractAllDataUrls(text: string, limit = 8): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  let from = 0;
  while (from < text.length && results.length < limit) {
    const start = text.indexOf('data:', from);
    if (start < 0) break;
    const comma = text.indexOf(',', start + 5);
    if (comma < 0 || comma - start > 128) {
      from = start + 5;
      continue;
    }
    const header = text.slice(start + 5, comma);
    if (!header.includes('/')) {
      from = start + 5;
      continue;
    }
    const isB64 = /;\s*base64/i.test(header);
    const prevChar = start > 0 ? text[start - 1] : '';
    const quoteChar = prevChar === '"' || prevChar === "'" ? prevChar : '';
    let end = comma + 1;
    if (isB64 && quoteChar) {
      // Allow whitespace/line-breaks inside quoted Base64 attribute values (common in email/AI exports)
      while (end < text.length) {
        const code = text.charCodeAt(end);
        if (text[end] === quoteChar) break;
        if (code === 32 || code === 10 || code === 13 || code === 9 || isDataUrlChar(code)) {
          end += 1;
        } else {
          break;
        }
      }
    } else {
      while (end < text.length && isDataUrlChar(text.charCodeAt(end))) {
        end += 1;
      }
    }
    if (end > comma + 1) {
      const candidate = text.slice(start, end);
      const key = `${candidate.length}:${candidate.slice(0, 48)}:${candidate.slice(-24)}`;
      if (!seen.has(key)) {
        seen.add(key);
        results.push(candidate);
      }
    }
    from = Math.max(end, comma + 1);
  }
  return results;
}

/** Remove BOM, normalize smart quotes, and unwrap leading/trailing prose or code fences. */
export function cleanLenientText(input: string): string {
  const withoutBom = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  // Skip global smart-quote replacement on multi-MB strings to avoid doubling RAM.
  if (withoutBom.length > HUGE_INPUT_THRESHOLD) {
    return withoutBom.trim();
  }
  return withoutBom
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'")
    .trim();
}

/** Remove trailing commas outside string literals so lenient AI-generated JSON parses cleanly. */
function stripTrailingCommas(json: string): string {
  if (json.length > HUGE_INPUT_THRESHOLD) return json;
  return json.replace(/,\s*([}\]])/g, '$1');
}

function tryParseJsonLenient(input: string): unknown | undefined {
  const cleaned = cleanLenientText(input);
  if (!cleaned) return undefined;

  // Fast path for huge strings (e.g. multi-MB video archives): never duplicate the string 4–6 times.
  if (cleaned.length > HUGE_INPUT_THRESHOLD) {
    try {
      return JSON.parse(cleaned);
    } catch {
      return undefined;
    }
  }

  const attempts: string[] = [cleaned, stripTrailingCommas(cleaned)];

  // Extract fenced JSON block if present
  const fence = cleaned.match(/```(?:json|JSON)?\s*\r?\n([\s\S]*?)```/);
  if (fence) {
    attempts.push(fence[1].trim(), stripTrailingCommas(fence[1].trim()));
  }

  // Extract first balanced outer { ... } or [ ... ] substring
  const firstObj = cleaned.indexOf('{');
  const lastObj = cleaned.lastIndexOf('}');
  if (firstObj >= 0 && lastObj > firstObj) {
    const slice = cleaned.slice(firstObj, lastObj + 1);
    attempts.push(slice, stripTrailingCommas(slice));
  }
  const firstArr = cleaned.indexOf('[');
  const lastArr = cleaned.lastIndexOf(']');
  if (firstArr >= 0 && lastArr > firstArr && (firstObj < 0 || firstArr < firstObj)) {
    const slice = cleaned.slice(firstArr, lastArr + 1);
    attempts.push(slice, stripTrailingCommas(slice));
  }

  for (const candidate of attempts) {
    try {
      return JSON.parse(candidate);
    } catch {
      // try next strategy
    }
  }
  return undefined;
}

function decodeDataUrl(url: string): { bytes: Uint8Array; mimeType: string; extension: string } | null {
  const commaIdx = url.indexOf(',');
  if (commaIdx < 0 || !url.startsWith('data:')) return null;
  const header = url.slice(5, commaIdx);
  const dataPart = url.slice(commaIdx + 1);
  const parts = header.split(';').map((p) => p.trim()).filter(Boolean);
  const mimeType = parts[0] && parts[0].includes('/') ? parts[0].toLowerCase() : 'application/octet-stream';
  const isBase64 = parts.some((p) => p.toLowerCase() === 'base64');

  try {
    const cleanData = isBase64 ? dataPart.replace(/\s+/g, '') : dataPart;
    const bytes = isBase64
      ? base64ToBytes(cleanData)
      : new TextEncoder().encode(decodeURIComponent(cleanData));
    const extension = mimeToExtension(mimeType);
    return { bytes, mimeType, extension };
  } catch {
    return null;
  }
}

function isBase64CharCode(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    (code >= 48 && code <= 57) || // 0-9
    code === 43 || // +
    code === 47 || // /
    code === 61 || // =
    code === 95 || // _
    code === 45 // -
  );
}

/** Zero-copy O(n) Base64 validator safe for arbitrarily long pasted payloads (100 MB+). */
function looksLikeBase64(raw: string, allowShort = false): boolean {
  const minLen = allowShort ? 12 : 32;
  let count = 0;
  let hasVariety = false;
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 32 || code === 10 || code === 13 || code === 9) continue;
    if (!isBase64CharCode(code)) return false;
    count += 1;
    if (!hasVariety && ((code >= 48 && code <= 57) || code === 43 || code === 47 || code === 61 || code === 95 || code === 45)) {
      hasVariety = true;
    }
  }
  if (count < minLen) return false;
  return count % 4 !== 1 && (hasVariety || count >= 64);
}

function tryDecodeRawBase64(
  raw: string,
  allowShort = false,
): { bytes: Uint8Array; mimeType: string; extension: string; signature: string } | null {
  if (!looksLikeBase64(raw, allowShort)) return null;
  try {
    const bytes = base64ToBytes(raw);
    if (bytes.length < 8) return null;
    const magic = detectMagicBytes(bytes);
    if (magic.suggestedMime && magic.signature !== 'Plain Text / UTF-8 Stream') {
      return {
        bytes,
        mimeType: magic.suggestedMime,
        extension: mimeToExtension(magic.suggestedMime),
        signature: magic.signature,
      };
    }
    // If URL-safe or padded explicit binary payload, still verify reasonable binary bytes
    if (raw.includes('=') || raw.includes('+') || raw.includes('/')) {
      if (magic.signature === 'Plain Text / UTF-8 Stream') {
        const text = new TextDecoder().decode(bytes);
        if (/<svg[\s>]/i.test(text)) {
          return { bytes, mimeType: 'image/svg+xml', extension: 'svg', signature: 'SVG Vector' };
        }
        return { bytes, mimeType: 'text/plain', extension: 'txt', signature: 'UTF-8 Text' };
      }
      if (bytes.length >= 16) {
        return { bytes, mimeType: 'application/octet-stream', extension: 'bin', signature: magic.signature };
      }
    }
  } catch {
    return null;
  }
  return null;
}

function isHtmlDocument(text: string): boolean {
  const head = text.trimStart().slice(0, 8192);
  if (/^(?:<\?xml[\s\S]*?)?<svg[\s>]/i.test(head)) return false;
  if (/^<!doctype\s+html\b/i.test(head)) return true;
  if (/<html[\s>]/i.test(head) && /<\/html>/i.test(text)) return true;
  if (/<(?:head|body)[\s>]/i.test(head) && /<\/(?:head|body)>/i.test(text)) return true;
  if (
    /^<(?:div|header|main|section|nav|article|form|canvas|style|script)\b/i.test(head) &&
    /<\/(?:div|header|main|section|nav|article|form|canvas|style|script)>/i.test(text)
  ) {
    return true;
  }
  return false;
}

function deriveHtmlFilename(html: string): string {
  const match = html.slice(0, 8192).match(/<title[^>]*>([^<]{1,120})<\/title>/i);
  if (!match) return 'document';
  const cleanedTitle = match[1]
    .replace(/&amp;/gi, 'and')
    .replace(/&[a-z]+;|&#\d+;/gi, ' ')
    .replace(/[^\w\s-]/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 48)
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return cleanedTitle || 'document';
}

function detectTextFormatByContent(text: string): { ext: string; mime: string; category: FileCategory; label: string; confidence: ImportConfidence } | null {
  const t = text.trim();
  if (!t) return null;

  if (/^WEBVTT(?:\s|$)/m.test(t.slice(0, 40))) {
    return { ext: 'vtt', mime: 'text/vtt', category: 'text', label: 'WebVTT Subtitles', confidence: 'high' };
  }
  if (/^\d+\r?\n\d{2}:\d{2}:\d{2},\d{3}\s+-->\s+\d{2}:\d{2}:\d{2},\d{3}/m.test(t)) {
    return { ext: 'srt', mime: 'application/x-subrip', category: 'text', label: 'SRT Subtitles', confidence: 'high' };
  }
  if (/^BEGIN:VCALENDAR/i.test(t)) {
    return { ext: 'ics', mime: 'text/calendar', category: 'text', label: 'iCalendar Event', confidence: 'high' };
  }
  if (/^BEGIN:VCARD/i.test(t)) {
    return { ext: 'vcf', mime: 'text/vcard', category: 'text', label: 'vCard Contact', confidence: 'high' };
  }
  if (isHtmlDocument(t)) {
    return { ext: 'html', mime: 'text/html', category: 'text', label: 'HTML Document / App', confidence: 'high' };
  }
  if (/(?:^<\?xml[\s\S]*?)?<svg[\s>]/i.test(t) && /<\/svg>/i.test(t)) {
    return { ext: 'svg', mime: 'image/svg+xml', category: 'image', label: 'SVG Vector Image', confidence: 'high' };
  }
  if (
    /^<!doctype\s+html/i.test(t) ||
    (/<html[\s>]/i.test(t) && /<\/html>/i.test(t)) ||
    (/<(?:style|script|body|head|canvas|div)[\s>]/i.test(t) &&
      (/<\/(?:style|script|body|head|canvas|div)>/i.test(t) || /@keyframes/i.test(t)))
  ) {
    return { ext: 'html', mime: 'text/html', category: 'text', label: 'HTML Document / App', confidence: 'high' };
  }
  if (/^<\?xml[\s>]/i.test(t)) {
    return { ext: 'xml', mime: 'application/xml', category: 'text', label: 'XML Document', confidence: 'high' };
  }
  if (/\\documentclass|\\begin\{document\}/.test(t)) {
    return { ext: 'tex', mime: 'application/x-tex', category: 'text', label: 'LaTeX Document', confidence: 'high' };
  }
  if (/^(?:import|export)\s.+from\s+['"]|:\s*(?:string|number|boolean)\s*[;=,)]|interface\s+\w+\s*\{/m.test(t)) {
    return { ext: 'ts', mime: 'text/typescript', category: 'text', label: 'TypeScript Source', confidence: 'medium' };
  }
  if (/^(?:const|let|var|function|async function|class)\s+\w+/m.test(t) && /[;{}]/.test(t)) {
    return { ext: 'js', mime: 'text/javascript', category: 'text', label: 'JavaScript Source', confidence: 'medium' };
  }
  if (/^def\s+\w+\(|^from\s+\w+\s+import\s+/m.test(t)) {
    return { ext: 'py', mime: 'text/x-python', category: 'text', label: 'Python Script', confidence: 'medium' };
  }
  if (/^(?:SELECT|INSERT|UPDATE|DELETE|CREATE TABLE|ALTER TABLE)\s+/im.test(t) && /;/m.test(t)) {
    return { ext: 'sql', mime: 'application/sql', category: 'text', label: 'SQL Script', confidence: 'medium' };
  }
  if (/^[.#@a-zA-Z*][\w\-.\s#:>,]+\{[\s\S]*?:[\s\S]*?;[\s\S]*?\}/.test(t) && !t.startsWith('{')) {
    return { ext: 'css', mime: 'text/css', category: 'text', label: 'CSS Stylesheet', confidence: 'medium' };
  }
  // CSV / TSV heuristic (at least 2 lines, consistent delimiter count >= 2)
  const lines = t.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length >= 2) {
    const commaCounts = lines.slice(0, 6).map((l) => (l.match(/,/g) || []).length);
    if (commaCounts[0] >= 2 && commaCounts.every((c) => c === commaCounts[0])) {
      return { ext: 'csv', mime: 'text/csv', category: 'xlsx', label: 'CSV Spreadsheet', confidence: 'medium' };
    }
    const tabCounts = lines.slice(0, 6).map((l) => (l.match(/\t/g) || []).length);
    if (tabCounts[0] >= 1 && tabCounts.every((c) => c === tabCounts[0])) {
      return { ext: 'tsv', mime: 'text/tab-separated-values', category: 'xlsx', label: 'TSV Spreadsheet', confidence: 'medium' };
    }
  }
  if (/^#{1,6}\s+\S/m.test(t) || /^\s*[-*]\s+\S/m.test(t)) {
    return { ext: 'md', mime: 'text/markdown', category: 'text', label: 'Markdown Document', confidence: 'medium' };
  }
  if (/^[a-zA-Z0-9_-]+:\s+\S/m.test(t) && lines.length >= 2 && !t.startsWith('{')) {
    return { ext: 'yaml', mime: 'application/yaml', category: 'text', label: 'YAML Data', confidence: 'medium' };
  }
  return null;
}

function makeFilename(base: string, ext: string): string {
  const safeBase = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^_+|_+$/g, '') || 'restored-file';
  if (ext && !safeBase.toLowerCase().endsWith(`.${ext.toLowerCase()}`)) {
    const dot = safeBase.lastIndexOf('.');
    const stem = dot > 0 ? safeBase.slice(0, dot) : safeBase;
    return `${stem}.${ext}`;
  }
  return safeBase;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function findSiblingString(obj: Record<string, unknown>, keys: string[]): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  }
  return undefined;
}

function collectJsonStringFields(node: unknown, path = '$', depth = 0, out: JsonFieldOption[] = []): JsonFieldOption[] {
  if (depth > 5 || out.length >= 40) return out;
  if (typeof node === 'string' && node.trim().length > 0) {
    const trimmed = node.trim();
    out.push({
      path,
      length: trimmed.length,
      preview: trimmed.length > 72 ? `${trimmed.slice(0, 72)}…` : trimmed,
      value: node,
    });
    return out;
  }
  if (Array.isArray(node)) {
    node.slice(0, 12).forEach((item, idx) => {
      collectJsonStringFields(item, `${path}[${idx}]`, depth + 1, out);
    });
    return out;
  }
  if (isRecord(node)) {
    Object.entries(node).slice(0, 24).forEach(([k, v]) => {
      collectJsonStringFields(v, `${path}.${k}`, depth + 1, out);
    });
  }
  return out;
}

function walkJsonForCandidates(
  node: unknown,
  path: string,
  depth: number,
  candidates: ImportCandidate[],
  inheritedFilename?: string,
  inheritedMime?: string,
): void {
  if (depth > 8 || candidates.length >= 16 || node === null || node === undefined) return;

  if (Array.isArray(node)) {
    node.forEach((item, idx) => {
      walkJsonForCandidates(item, `${path}[${idx}]`, depth + 1, candidates, inheritedFilename, inheritedMime);
    });
    return;
  }

  if (!isRecord(node)) return;

  const objFilename =
    findSiblingString(node, ['filename', 'fileName', 'file_name', 'name', 'title']) || inheritedFilename;
  const objMime =
    findSiblingString(node, ['mime_type', 'mimeType', 'media_type', 'mediaType', 'content_type', 'contentType']) ||
    inheritedMime;

  // Handle Gemini `inline_data` / `inlineData` & Claude `source: { type: 'base64', media_type, data }`
  for (const inlineKey of ['inline_data', 'inlineData', 'source', 'file_data', 'fileData']) {
    const sub = node[inlineKey];
    if (isRecord(sub) && typeof sub.data === 'string' && sub.data.length > 8) {
      const mime =
        findSiblingString(sub, ['mime_type', 'mimeType', 'media_type', 'mediaType', 'content_type']) ||
        objMime ||
        'application/octet-stream';
      try {
        const bytes = base64ToBytes(sub.data);
        const magic = detectMagicBytes(bytes);
        const finalMime = mime !== 'application/octet-stream' ? mime : magic.suggestedMime || mime;
        const ext = mimeToExtension(finalMime);
        candidates.push({
          id: `json-inline-${candidates.length}`,
          kind: 'json-extracted',
          label: `${ext.toUpperCase()} payload (${path}.${inlineKey})`,
          sourceDetail: `Extracted from ${path}.${inlineKey}.data`,
          confidence: 'high',
          filename: makeFilename(objFilename || 'extracted-media', ext),
          extension: ext,
          mimeType: finalMime,
          category: detectCategory(`file.${ext}`, finalMime),
          sizeBytes: bytes.length,
          bytes,
        });
      } catch {
        // invalid base64
      }
    }
  }

  // Handle OpenAI `image_url: { url: "..." }`
  if (isRecord(node.image_url) && typeof node.image_url.url === 'string') {
    const urlStr = node.image_url.url.trim();
    if (urlStr.startsWith('data:')) {
      const decoded = decodeDataUrl(urlStr);
      if (decoded) {
        candidates.push({
          id: `json-imgurl-${candidates.length}`,
          kind: 'data-url',
          label: `${decoded.extension.toUpperCase()} image (${path}.image_url.url)`,
          sourceDetail: `Decoded data URL from ${path}.image_url.url`,
          confidence: 'high',
          filename: makeFilename(objFilename || 'image', decoded.extension),
          extension: decoded.extension,
          mimeType: decoded.mimeType,
          category: detectCategory(`file.${decoded.extension}`, decoded.mimeType),
          sizeBytes: decoded.bytes.length,
          bytes: decoded.bytes,
        });
      }
    } else if (isSafeHttpUrl(urlStr)) {
      candidates.push({
        id: `json-remote-${candidates.length}`,
        kind: 'remote-url',
        label: `Remote image URL (${path}.image_url.url)`,
        sourceDetail: urlStr,
        confidence: 'medium',
        filename: objFilename || 'remote-image.png',
        extension: 'png',
        mimeType: 'image/png',
        category: 'image',
        sizeBytes: 0,
        bytes: null,
        remoteUrl: urlStr,
      });
    }
  }

  // Inspect priority string keys
  const PAYLOAD_KEYS = [
    'svg',
    'html',
    'xml',
    'css',
    'b64_json',
    'base64',
    'b64',
    'data',
    'content',
    'text',
    'code',
    'markdown',
    'image',
    'audio',
    'video',
    'file',
    'url',
    'download_url',
    'image_url',
    'audio_url',
    'video_url',
  ];

  for (const key of PAYLOAD_KEYS) {
    const val = node[key];
    if (typeof val !== 'string') continue;
    const trimmed = val.trim();
    if (trimmed.length < 4) continue;
    const fieldPath = `${path}.${key}`;

    // 1. Direct data URL
    if (trimmed.startsWith('data:')) {
      const decoded = decodeDataUrl(trimmed);
      if (decoded) {
        candidates.push({
          id: `json-dataurl-${candidates.length}`,
          kind: 'data-url',
          label: `${decoded.extension.toUpperCase()} from ${key}`,
          sourceDetail: `Decoded data URL at ${fieldPath}`,
          confidence: 'high',
          filename: makeFilename(objFilename || key, decoded.extension),
          extension: decoded.extension,
          mimeType: decoded.mimeType,
          category: detectCategory(`file.${decoded.extension}`, decoded.mimeType),
          sizeBytes: decoded.bytes.length,
          bytes: decoded.bytes,
        });
        continue;
      }
    }

    // 2. Remote URL
    if (isSafeHttpUrl(trimmed) && (key.includes('url') || key === 'image' || key === 'audio' || key === 'video' || key === 'file')) {
      const urlPath = new URL(trimmed).pathname;
      const extMatch = urlPath.match(/\.([a-zA-Z0-9]{2,5})$/);
      const ext = extMatch ? extMatch[1].toLowerCase() : key === 'audio' ? 'mp3' : key === 'video' ? 'mp4' : 'bin';
      const entry = getExtensionEntry(ext);
      candidates.push({
        id: `json-url-${candidates.length}`,
        kind: 'remote-url',
        label: `Remote URL from ${key}`,
        sourceDetail: trimmed,
        confidence: 'medium',
        filename: objFilename || urlPath.split('/').pop() || `download.${ext}`,
        extension: ext,
        mimeType: objMime || entry?.mime || 'application/octet-stream',
        category: entry?.category || detectCategory(`f.${ext}`, objMime || ''),
        sizeBytes: 0,
        bytes: null,
        remoteUrl: trimmed,
      });
      continue;
    }

    // 3. Explicit SVG / HTML / XML / CSS keys
    if (key === 'svg' || (/<svg[\s>]/i.test(trimmed) && /<\/svg>/i.test(trimmed))) {
      const bytes = new TextEncoder().encode(trimmed);
      candidates.push({
        id: `json-svg-${candidates.length}`,
        kind: 'json-extracted',
        label: `SVG Vector from ${fieldPath}`,
        sourceDetail: `Extracted SVG markup (${trimmed.length} chars)`,
        confidence: 'high',
        filename: makeFilename(objFilename || 'artwork', 'svg'),
        extension: 'svg',
        mimeType: 'image/svg+xml',
        category: 'image',
        sizeBytes: bytes.length,
        bytes,
      });
      continue;
    }

    if (key === 'html' || /<!doctype html/i.test(trimmed) || (/<html[\s>]/i.test(trimmed) && /<\/html>/i.test(trimmed))) {
      const bytes = new TextEncoder().encode(trimmed);
      candidates.push({
        id: `json-html-${candidates.length}`,
        kind: 'json-extracted',
        label: `HTML Document from ${fieldPath}`,
        sourceDetail: `Extracted HTML markup (${trimmed.length} chars)`,
        confidence: 'high',
        filename: makeFilename(objFilename || 'page', 'html'),
        extension: 'html',
        mimeType: 'text/html',
        category: 'text',
        sizeBytes: bytes.length,
        bytes,
      });
      continue;
    }

    // 4. Base64 binary payloads
    if (['b64_json', 'base64', 'b64', 'data', 'image', 'audio', 'video', 'file'].includes(key)) {
      const explicitBinaryKey = key !== 'data';
      const decodedB64 = tryDecodeRawBase64(trimmed, explicitBinaryKey);
      if (decodedB64) {
        const finalMime = objMime && objMime !== 'application/octet-stream' ? objMime : decodedB64.mimeType;
        const finalExt = objMime ? mimeToExtension(objMime) : decodedB64.extension;
        candidates.push({
          id: `json-b64-${candidates.length}`,
          kind: 'json-extracted',
          label: `${finalExt.toUpperCase()} Base64 from ${fieldPath}`,
          sourceDetail: `Decoded Base64 (${decodedB64.signature})`,
          confidence: 'high',
          filename: makeFilename(objFilename || key, finalExt),
          extension: finalExt,
          mimeType: finalMime,
          category: detectCategory(`file.${finalExt}`, finalMime),
          sizeBytes: decodedB64.bytes.length,
          bytes: decodedB64.bytes,
        });
        continue;
      }
    }

    // 5. General text/code/content/markdown field (skip tiny single-word labels unless explicitly filename-backed)
    if (['content', 'text', 'code', 'markdown', 'xml', 'css'].includes(key) && trimmed.length >= 12) {
      const sniff = detectTextFormatByContent(trimmed);
      const extFromName = objFilename && objFilename.includes('.') ? objFilename.split('.').pop()!.toLowerCase() : undefined;
      const ext =
        extFromName ||
        (key === 'markdown' ? 'md' : key === 'xml' ? 'xml' : key === 'css' ? 'css' : sniff?.ext || (objMime ? mimeToExtension(objMime) : 'txt'));
      const entry = getExtensionEntry(ext);
      const mime = objMime || entry?.mime || sniff?.mime || 'text/plain';
      const bytes = new TextEncoder().encode(val);
      candidates.push({
        id: `json-text-${candidates.length}`,
        kind: 'json-extracted',
        label: `${ext.toUpperCase()} content from ${fieldPath}`,
        sourceDetail: `Text payload (${trimmed.length.toLocaleString()} chars)`,
        confidence: sniff || key === 'code' || key === 'markdown' ? 'high' : 'medium',
        filename: makeFilename(objFilename || 'extracted', ext),
        extension: ext,
        mimeType: mime,
        category: entry?.category || sniff?.category || detectCategory(`file.${ext}`, mime),
        sizeBytes: bytes.length,
        bytes,
      });
    }
  }

  // Recurse into child objects and arrays
  for (const [k, v] of Object.entries(node)) {
    if (isRecord(v) || Array.isArray(v)) {
      walkJsonForCandidates(v, `${path}.${k}`, depth + 1, candidates, objFilename, objMime);
    }
  }
}

function extractFencedBlocks(text: string): ImportCandidate[] {
  const out: ImportCandidate[] = [];
  const regex = /```([a-zA-Z0-9_+-]*)[ \t]*\r?\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  let index = 0;
  while ((match = regex.exec(text)) !== null && out.length < 12) {
    const langTag = match[1].trim();
    const body = match[2];
    if (!body.trim()) continue;
    const meta = langTag ? languageTagToFileMeta(langTag) : null;
    const contentSniff = detectTextFormatByContent(body);
    const ext = meta?.ext || contentSniff?.ext || 'txt';
    const mime = meta?.mime || contentSniff?.mime || 'text/plain';
    const category = meta?.category || contentSniff?.category || 'text';
    const bytes = new TextEncoder().encode(body);
    out.push({
      id: `fence-${index}`,
      kind: 'code-block',
      label: `Code block (${ext.toUpperCase()})`,
      sourceDetail: langTag ? `Fenced \`\`\`${langTag} block` : 'Detected fenced code block',
      confidence: langTag || contentSniff?.confidence === 'high' ? 'high' : 'medium',
      filename: makeFilename(`snippet-${index + 1}`, ext),
      extension: ext,
      mimeType: mime,
      category,
      sizeBytes: bytes.length,
      bytes,
    });
    index += 1;
  }
  return out;
}

/** Universal text importer: detects TextVault archives, data URLs, Base64, raw formats, AI JSON wrappers, and mixed text. */
export function detectImportCandidates(rawInput: string, sourceFilename?: string): ImportDetectionResult {
  const cleaned = cleanLenientText(rawInput);
  if (!cleaned) {
    return { status: 'empty', candidates: [], jsonFields: [] };
  }

  const candidates: ImportCandidate[] = [];

  // 1. Try TextVault package (strict first, then lenient stripped-fence / outer-brace JSON for smaller inputs)
  const tvAttempts: string[] = [cleaned];
  if (cleaned.length <= HUGE_INPUT_THRESHOLD) {
    const fenceMatch = cleaned.match(/```(?:json|yaml|yml|md|markdown|txt|text)?\s*\r?\n([\s\S]*?)```/);
    if (fenceMatch) tvAttempts.push(fenceMatch[1].trim());
    const braceStart = cleaned.indexOf('{');
    const braceEnd = cleaned.lastIndexOf('}');
    if (braceStart >= 0 && braceEnd > braceStart) {
      const slice = cleaned.slice(braceStart, braceEnd + 1);
      tvAttempts.push(slice, stripTrailingCommas(slice));
    }
  }

  for (const attempt of tvAttempts) {
    const parsed = parsePackageText(attempt);
    if (parsed.pkg) {
      const hasLayerA = Boolean(parsed.pkg.layerA);
      const ext = parsed.pkg.header.extension || mimeToExtension(parsed.pkg.header.mimeType);
      candidates.push({
        id: 'textvault-primary',
        kind: hasLayerA ? 'textvault-package' : 'layerb-only',
        label: hasLayerA
          ? `TextVault Archive (${parsed.format.toUpperCase()})`
          : 'Layer B-Only Package (Approximation)',
        sourceDetail: hasLayerA
          ? `${parsed.pkg.header.chunkCount} chunk(s) · SHA-256 verifiable`
          : 'No Layer A binary stream — approximate rebuild available',
        confidence: 'high',
        filename: parsed.pkg.header.filename,
        extension: ext,
        mimeType: parsed.pkg.header.mimeType,
        category: parsed.pkg.header.category,
        sizeBytes: parsed.pkg.header.sizeBytes,
        bytes: null,
        pkg: parsed.pkg,
        packageFormat: parsed.format,
      });
      return { status: 'detected', candidates, jsonFields: [] };
    }
  }

  // 1b. Detect truncated TextVault JSON archive (e.g., large video .tvault.json cut off during copy/download)
  const headSlice = cleaned.slice(0, 2000);
  if (headSlice.includes('"format"') && headSlice.includes('textvault-package')) {
    const fnameMatch = headSlice.match(/"filename"\s*:\s*"([^"]+)"/);
    const sizeMatch = headSlice.match(/"sizeBytes"\s*:\s*(\d+)/);
    const chunksMatch = headSlice.match(/"chunkCount"\s*:\s*(\d+)/);
    const targetName = fnameMatch?.[1] || 'archive';
    const expectedSize = sizeMatch ? Number(sizeMatch[1]) : 0;
    const expectedChunks = chunksMatch ? Number(chunksMatch[1]) : 0;
    const detail = [
      `This looks like a TextVault archive for "${targetName}", but the JSON is incomplete or corrupted.`,
      expectedSize > 0
        ? `Expected original size: ${expectedSize.toLocaleString()} bytes${expectedChunks > 0 ? ` across ${expectedChunks} chunk(s)` : ''}; received ${rawInput.length.toLocaleString()} text characters.`
        : `Received ${rawInput.length.toLocaleString()} text characters.`,
      'Large video archives are commonly truncated by chat apps, clipboard limits, or interrupted downloads. Upload the full original .tvault.json file using Upload / ZIP.',
    ].join(' ');
    return {
      status: 'no-payload',
      candidates: [],
      jsonFields: [],
      errorMessage: detail,
    };
  }

  // 2. Direct Data URL (entire input or embedded inside text)
  if (cleaned.startsWith('data:')) {
    const decoded = decodeDataUrl(cleaned);
    if (decoded) {
      const integrity = checkBinaryIntegrity(decoded.bytes, decoded.mimeType, rawInput.length);
      candidates.push({
        id: 'data-url-direct',
        kind: 'data-url',
        label: `Data URL (${decoded.extension.toUpperCase()})`,
        sourceDetail: integrity.truncated
          ? `MIME ${decoded.mimeType} · Incomplete / truncated payload`
          : `MIME ${decoded.mimeType}`,
        confidence: integrity.truncated ? 'low' : 'high',
        filename: makeFilename('decoded-file', decoded.extension),
        extension: decoded.extension,
        mimeType: decoded.mimeType,
        category: detectCategory(`file.${decoded.extension}`, decoded.mimeType),
        sizeBytes: decoded.bytes.length,
        bytes: decoded.bytes,
        integrity,
      });
      return { status: 'detected', candidates, jsonFields: [] };
    }
  }

  // 3. Raw Base64 (standard or URL-safe — no artificial length cap)
  const rawB64 = tryDecodeRawBase64(cleaned);
  if (rawB64) {
    const integrity = checkBinaryIntegrity(rawB64.bytes, rawB64.mimeType, rawInput.length);
    candidates.push({
      id: 'raw-base64',
      kind: 'raw-base64',
      label: `Raw Base64 (${rawB64.signature})`,
      sourceDetail: integrity.truncated
        ? `Sniffed ${rawB64.mimeType} · Incomplete / truncated payload`
        : `Sniffed ${rawB64.mimeType} from decoded bytes`,
      confidence: integrity.truncated ? 'low' : rawB64.extension === 'bin' ? 'medium' : 'high',
      filename: makeFilename('decoded-payload', rawB64.extension),
      extension: rawB64.extension,
      mimeType: rawB64.mimeType,
      category: detectCategory(`file.${rawB64.extension}`, rawB64.mimeType),
      sizeBytes: rawB64.bytes.length,
      bytes: rawB64.bytes,
      integrity,
    });
    return { status: 'detected', candidates, jsonFields: [] };
  }

  // 4. Direct JSON wrapper inspection (AI Generation Briefs, OpenAI, Gemini, Claude, custom AI JSON)
  const parsedJson = tryParseJsonLenient(cleaned);
  if (parsedJson !== undefined && (cleaned.startsWith('{') || cleaned.startsWith('[') || /```json/i.test(cleaned))) {
    const rawJsonBytes = new TextEncoder().encode(
      typeof parsedJson === 'object' && parsedJson !== null
        ? JSON.stringify(parsedJson, null, 2)
        : rawInput.replace(/^\uFEFF/, ''),
    );

    const brief = detectGenerationBrief(parsedJson);
    if (brief) {
      const briefCandidate: ImportCandidate = {
        id: 'generation-brief',
        kind: 'generation-brief',
        label: brief.kind === 'video-brief' ? 'AI Video Generation Brief (JSON)' : 'AI Image Generation Brief (JSON)',
        sourceDetail: `This is a generation brief, not a video file · ${brief.scenes.length} scene(s)`,
        confidence: 'high',
        filename: makeFilename(brief.title.toLowerCase().replace(/\s+/g, '-'), 'json'),
        extension: 'json',
        mimeType: 'application/json',
        category: 'text',
        sizeBytes: rawJsonBytes.length,
        bytes: rawJsonBytes,
        brief,
      };
      const rawJsonOption: ImportCandidate = {
        id: 'raw-json-file',
        kind: 'text-file',
        label: 'Raw JSON File (.json)',
        sourceDetail: 'Save the raw JSON text directly',
        confidence: 'medium',
        filename: makeFilename(brief.title.toLowerCase().replace(/\s+/g, '-'), 'json'),
        extension: 'json',
        mimeType: 'application/json',
        category: 'text',
        sizeBytes: rawJsonBytes.length,
        bytes: rawJsonBytes,
      };
      return { status: 'detected', candidates: [briefCandidate, rawJsonOption], jsonFields: [] };
    }

    if (cleaned.startsWith('{') || cleaned.startsWith('[')) {
      walkJsonForCandidates(parsedJson, '$', 0, candidates);
      const jsonFields = collectJsonStringFields(parsedJson);

      const rawJsonOption: ImportCandidate = {
        id: 'raw-json-file',
        kind: 'text-file',
        label: 'Raw JSON File (.json)',
        sourceDetail: 'Save the pasted JSON text directly',
        confidence: candidates.length > 0 ? 'low' : 'medium',
        filename: 'data.json',
        extension: 'json',
        mimeType: 'application/json',
        category: 'text',
        sizeBytes: rawJsonBytes.length,
        bytes: rawJsonBytes,
      };

      if (candidates.length > 0) {
        candidates.sort((a, b) => {
          const score = (c: ImportCandidate) =>
            (c.confidence === 'high' ? 10 : c.confidence === 'medium' ? 5 : 1) +
            (c.kind === 'data-url' || c.kind === 'json-extracted' ? 4 : 0) +
            (c.extension === 'svg' || c.category === 'image' || c.category === 'audio' || c.category === 'video' ? 3 : 0);
          return score(b) - score(a);
        });
        candidates.push(rawJsonOption);
        return { status: 'detected', candidates, jsonFields };
      }

      const keys = isRecord(parsedJson) ? Object.keys(parsedJson).slice(0, 8) : ['array'];
      return {
        status: 'no-payload',
        candidates: [rawJsonOption],
        jsonFields,
        errorMessage: `Found JSON with keys (${keys.join(', ')}) but no binary or media payload. Next step: select a field below to extract it as a file, or download the raw JSON as data.json.`,
      };
    }
  }

  // 5. Mixed text: look for fenced code blocks, embedded data URLs, or inline SVG
  const fenced = cleaned.length <= HUGE_INPUT_THRESHOLD ? extractFencedBlocks(cleaned) : [];
  candidates.push(...fenced);

  const htmlProbe = /<(?:!doctype\s+html|html|head|body|div|img|style|script)\b/i.test(cleaned.slice(0, 4000));
  const htmlAssetsForRaw = htmlProbe ? scanHtmlAssets(cleaned) : undefined;

  if (htmlAssetsForRaw && htmlAssetsForRaw.embeddedData.length > 0) {
    htmlAssetsForRaw.embeddedData.slice(0, 8).forEach((asset, idx) => {
      if (!asset.bytes || !asset.mimeType) return;
      const ext = mimeToExtension(asset.mimeType);
      const integrity = checkBinaryIntegrity(asset.bytes, asset.mimeType, rawInput.length);
      const baseLabel = asset.label && asset.label !== 'asset' ? asset.label : `Embedded ${ext.toUpperCase()}`;
      candidates.push({
        id: `embedded-data-url-${idx}`,
        kind: 'data-url',
        label:
          htmlAssetsForRaw.embeddedData.length > 1
            ? `${baseLabel} (${ext.toUpperCase()} #${idx + 1})`
            : `Embedded ${ext.toUpperCase()} (${baseLabel})`,
        sourceDetail: integrity.truncated
          ? `Extracted from HTML (${asset.mimeType}) · Incomplete / truncated`
          : `Extracted from HTML (${asset.mimeType}, ${asset.bytes.length.toLocaleString()} bytes)`,
        confidence: integrity.truncated ? 'low' : 'high',
        filename: makeFilename(asset.filename.replace(/\.[^.]+$/, '') || 'embedded-file', ext),
        extension: ext,
        mimeType: asset.mimeType,
        category: detectCategory(`file.${ext}`, asset.mimeType),
        sizeBytes: asset.bytes.length,
        bytes: asset.bytes,
        integrity,
      });
    });
  } else {
    const embeddedDataUrls = extractAllDataUrls(cleaned, 6);
    embeddedDataUrls.forEach((embeddedDataUrl, idx) => {
      const decoded = decodeDataUrl(embeddedDataUrl);
      if (!decoded) return;
      const integrity = checkBinaryIntegrity(decoded.bytes, decoded.mimeType, rawInput.length);
      candidates.push({
        id: `embedded-data-url-${idx}`,
        kind: 'data-url',
        label: `Embedded Data URL (${decoded.extension.toUpperCase()})`,
        sourceDetail: integrity.truncated
          ? `Extracted from mixed text (${decoded.mimeType}) · Incomplete / truncated`
          : `Extracted from mixed text (${decoded.mimeType})`,
        confidence: integrity.truncated ? 'low' : 'high',
        filename: makeFilename(embeddedDataUrls.length > 1 ? `embedded-file-${idx + 1}` : 'embedded-file', decoded.extension),
        extension: decoded.extension,
        mimeType: decoded.mimeType,
        category: detectCategory(`file.${decoded.extension}`, decoded.mimeType),
        sizeBytes: decoded.bytes.length,
        bytes: decoded.bytes,
        integrity,
      });
    });
  }

  // Embedded <svg>...</svg> block(s) inside text/prose without fences
  let extractedSvgCount = 0;
  if (cleaned.length <= HUGE_INPUT_THRESHOLD && !candidates.some((c) => c.extension === 'svg')) {
    const svgBlocks = extractTopLevelSvgs(cleaned, 12);
    extractedSvgCount = svgBlocks.length;
    svgBlocks.forEach((block, idx) => {
      const svgText = block.svg;
      const bytes = new TextEncoder().encode(svgText);
      const integrity = checkMarkupIntegrity(svgText, 'svg');
      const dimPart = block.dimensions ? `${block.dimensions.width}×${block.dimensions.height}` : '';
      const metaParts = [block.label, dimPart].filter(Boolean).join(' · ');
      const isMultiple = svgBlocks.length > 1;
      const label = isMultiple
        ? `SVG Vector #${idx + 1}${metaParts ? ` (${metaParts})` : ''}`
        : `SVG Vector Image${metaParts ? ` (${metaParts})` : ''}`;
      candidates.push({
        id: `inline-svg-${idx}`,
        kind: 'text-file',
        label,
        sourceDetail: `Extracted <svg> element (${svgText.length.toLocaleString()} chars${dimPart ? `, ${dimPart}` : ''})`,
        confidence: integrity.truncated ? 'low' : 'high',
        filename: isMultiple ? `artwork-${idx + 1}.svg` : 'artwork.svg',
        extension: 'svg',
        mimeType: 'image/svg+xml',
        category: 'image',
        sizeBytes: bytes.length,
        bytes,
        integrity,
      });
    });
  }

  // 5b. Python / Colab video-generation scripts (e.g. StableVideoDiffusionPipeline, diffusers, moviepy)
  const videoScript = detectVideoScript(cleaned);
  if (videoScript) {
    const scriptBytes = new TextEncoder().encode(rawInput.replace(/^\uFEFF/, ''));
    const stem = videoScript.outputFilename.replace(/\.[^.]+$/, '') || 'video_script';
    candidates.push({
      id: 'python-video-script',
      kind: 'video-script',
      label: 'Python Video Script (.py / Colab)',
      sourceDetail: `Executable script, not a video file · target ${videoScript.outputFilename} (Colab .ipynb & motion preview ready)`,
      confidence: 'high',
      filename: makeFilename(stem, 'py'),
      extension: 'py',
      mimeType: 'text/x-python',
      category: 'text',
      sizeBytes: scriptBytes.length,
      bytes: scriptBytes,
      videoScript,
    });
    candidates.push({
      id: 'raw-script-text',
      kind: 'text-file',
      label: 'Raw Python Source (.py)',
      sourceDetail: 'Download the pasted Python code directly',
      confidence: 'medium',
      filename: makeFilename(stem, 'py'),
      extension: 'py',
      mimeType: 'text/x-python',
      category: 'text',
      sizeBytes: scriptBytes.length,
      bytes: scriptBytes,
    });
    return { status: 'detected', candidates, jsonFields: [] };
  }

  // 5c. Python matplotlib vector drawing scripts (render directly to SVG + PNG export!)
  const mplRender = renderMatplotlibScript(cleaned);
  if (mplRender) {
    const svgBytes = new TextEncoder().encode(mplRender.svg);
    const scriptBytes = new TextEncoder().encode(rawInput.replace(/^\uFEFF/, ''));
    const stem = mplRender.outputFilename.replace(/\.[^.]+$/, '') || 'matplotlib-artwork';
    candidates.push({
      id: 'matplotlib-rendered-svg',
      kind: 'text-file',
      label: `Generated Image from Matplotlib (${mplRender.width}×${mplRender.height})`,
      sourceDetail: `Rendered ${mplRender.elementCount} vector shapes from Python script · click Download PNG for ${mplRender.outputFilename}`,
      confidence: 'high',
      filename: makeFilename(stem, 'svg'),
      extension: 'svg',
      mimeType: 'image/svg+xml',
      category: 'image',
      sizeBytes: svgBytes.length,
      bytes: svgBytes,
    });
    candidates.push({
      id: 'raw-matplotlib-py',
      kind: 'text-file',
      label: 'Raw Python Source (.py)',
      sourceDetail: 'Download the pasted matplotlib script directly',
      confidence: 'medium',
      filename: makeFilename(stem, 'py'),
      extension: 'py',
      mimeType: 'text/x-python',
      category: 'text',
      sizeBytes: scriptBytes.length,
      bytes: scriptBytes,
    });
    return { status: 'detected', candidates, jsonFields: [] };
  }

  // 6. Direct raw text format detection (SVG, HTML, XML, CSV, SRT, VTT, ICS, VCF, LaTeX, code, MD, TXT)
  const isFullHtml = isHtmlDocument(cleaned);
  const sniff = detectTextFormatByContent(cleaned);
  const rawSansBom = rawInput.replace(/^\uFEFF/, '');
  const normalizedHtml = sniff?.ext === 'html' ? normalizeInlineDataUrls(rawSansBom) : rawSansBom;
  const fullTextBytes = new TextEncoder().encode(normalizedHtml);
  const skipConcatenatedSvg = sniff?.ext === 'svg' && extractedSvgCount > 0;
  if (
    sniff &&
    !skipConcatenatedSvg &&
    !candidates.some((c) => c.kind === 'text-file' && c.extension === sniff.ext && c.sizeBytes === fullTextBytes.length)
  ) {
    const markupIntegrity =
      sniff.ext === 'html' || sniff.ext === 'svg' ? checkMarkupIntegrity(cleaned, sniff.ext) : undefined;
    const assetsForCandidate =
      sniff.ext === 'html' || sniff.ext === 'svg'
        ? htmlAssetsForRaw ?? scanHtmlAssets(normalizedHtml)
        : undefined;
    const missingCount = assetsForCandidate?.missingRelative.length ?? 0;
    const embeddedCount = assetsForCandidate?.embeddedData.length ?? 0;
    const detailParts: string[] = [
      `Detected directly from content (${fullTextBytes.length.toLocaleString()} bytes)`,
    ];
    if (missingCount > 0) {
      detailParts.push(
        `${missingCount} missing local asset${missingCount === 1 ? '' : 's'} (e.g. ${assetsForCandidate!.missingRelative[0].rawUrl}) — attach below to embed`,
      );
    }
    if (embeddedCount > 0) {
      detailParts.push(`${embeddedCount} embedded Base64 asset${embeddedCount === 1 ? '' : 's'} detected`);
    }
    if (markupIntegrity?.truncated) {
      detailParts.push('Incomplete / truncated');
    }
    const baseName = sourceFilename
      ? sourceFilename.replace(/\.[^.]+$/, '')
      : sniff.ext === 'svg'
        ? 'artwork'
        : sniff.ext === 'html'
          ? deriveHtmlFilename(normalizedHtml)
          : 'document';
    candidates.push({
      id: 'raw-text-sniffed',
      kind: 'text-file',
      label: sniff.label,
      sourceDetail: detailParts.join(' · '),
      confidence: markupIntegrity?.truncated ? 'low' : sniff.confidence,
      filename: makeFilename(baseName, sniff.ext),
      extension: sniff.ext,
      mimeType: sniff.mime,
      category: sniff.category,
      sizeBytes: fullTextBytes.length,
      bytes: fullTextBytes,
      integrity: markupIntegrity,
      htmlAssets: assetsForCandidate,
    });
  } else if (candidates.length === 0) {
    // Plain text fallback — never fail!
    candidates.push({
      id: 'plain-text-fallback',
      kind: 'text-file',
      label: 'Plain Text (.txt)',
      sourceDetail: 'Exact UTF-8 text preserved',
      confidence: 'low',
      filename: sourceFilename ? makeFilename(sourceFilename, 'txt') : 'note.txt',
      extension: 'txt',
      mimeType: 'text/plain',
      category: 'text',
      sizeBytes: fullTextBytes.length,
      bytes: fullTextBytes,
    });
  }

  candidates.sort((a, b) => {
    const score = (c: ImportCandidate) => {
      let s = c.confidence === 'high' ? 10 : c.confidence === 'medium' ? 5 : 1;
      if (c.kind === 'code-block' || c.kind === 'data-url') s += 2;
      if (isFullHtml && c.id === 'raw-text-sniffed' && c.extension === 'html') s += 5;
      if (!isFullHtml && c.extension === 'svg') s += 3;
      return s;
    };
    return score(b) - score(a);
  });

  return { status: 'detected', candidates, jsonFields: [] };
}

/** Build a candidate directly from a user-selected JSON field path. */
export function candidateFromJsonField(field: JsonFieldOption): ImportCandidate {
  const val = field.value.trim();
  if (val.startsWith('data:')) {
    const decoded = decodeDataUrl(val);
    if (decoded) {
      return {
        id: `picked-${field.path}`,
        kind: 'data-url',
        label: `Field ${field.path} (${decoded.extension.toUpperCase()})`,
        sourceDetail: `Decoded data URL from ${field.path}`,
        confidence: 'high',
        filename: makeFilename(field.path.split('.').pop() || 'file', decoded.extension),
        extension: decoded.extension,
        mimeType: decoded.mimeType,
        category: detectCategory(`f.${decoded.extension}`, decoded.mimeType),
        sizeBytes: decoded.bytes.length,
        bytes: decoded.bytes,
      };
    }
  }
  const b64 = tryDecodeRawBase64(val);
  if (b64) {
    return {
      id: `picked-${field.path}`,
      kind: 'json-extracted',
      label: `Field ${field.path} (${b64.extension.toUpperCase()})`,
      sourceDetail: `Decoded Base64 from ${field.path}`,
      confidence: 'high',
      filename: makeFilename(field.path.split('.').pop() || 'file', b64.extension),
      extension: b64.extension,
      mimeType: b64.mimeType,
      category: detectCategory(`f.${b64.extension}`, b64.mimeType),
      sizeBytes: b64.bytes.length,
      bytes: b64.bytes,
    };
  }
  const sniff = detectTextFormatByContent(val);
  const ext = sniff?.ext || 'txt';
  const entry = getExtensionEntry(ext);
  const bytes = new TextEncoder().encode(field.value);
  return {
    id: `picked-${field.path}`,
    kind: 'json-extracted',
    label: `Field ${field.path} (${ext.toUpperCase()})`,
    sourceDetail: `Extracted string from ${field.path}`,
    confidence: sniff ? 'high' : 'medium',
    filename: makeFilename(field.path.split('.').pop() || 'field', ext),
    extension: ext,
    mimeType: entry?.mime || 'text/plain',
    category: entry?.category || 'text',
    sizeBytes: bytes.length,
    bytes,
  };
}

/** Generate a standalone TextVault package checksum for arbitrary decoded candidate bytes. */
export async function computeCandidateSha256(bytes: Uint8Array): Promise<string> {
  return sha256Hex(bytes);
}

/** Utility helper used by File -> Text for Data URL output mode. */
export function buildDataUrl(bytes: Uint8Array, mimeType: string): string {
  return `data:${mimeType || 'application/octet-stream'};base64,${bytesToBase64(bytes)}`;
}
