import { gzip, ungzip } from 'pako';
import { dump as yamlDump, load as yamlLoad } from 'js-yaml';
import { base64ToBytes, bytesToBase64, toArrayBuffer } from './bytes';
export { base64ToBytes, bytesToBase64 } from './bytes';
import type {
  ChunkIssue,
  EncryptionEnvelope,
  FileCategory,
  OutputFormat,
  VaultChunk,
  VaultHeader,
  VaultLayerA,
  VaultLayerB,
  VaultPackage,
  VerificationReport,
} from '../types/vault';

export const APP_VERSION = '1.0.0';
export const DEFAULT_CHUNK_SIZE = 64 * 1024; // 64 KB of base64 text per chunk
const KDF_ITERATIONS = 120_000;

/** Compute lowercase hex SHA-256 checksum via Web Crypto API. */
export async function sha256Hex(data: Uint8Array | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const hash = await crypto.subtle.digest('SHA-256', toArrayBuffer(bytes));
  const view = new Uint8Array(hash);
  let out = '';
  for (let i = 0; i < view.length; i += 1) {
    out += view[i].toString(16).padStart(2, '0');
  }
  return out;
}

/** Infer extension cleanly (lowercase, no leading dot). */
export function getExtension(filename: string): string {
  const idx = filename.lastIndexOf('.');
  if (idx <= 0 || idx === filename.length - 1) return '';
  return filename.slice(idx + 1).toLowerCase();
}

/** Determine high-level file category from extension and MIME type. */
export function detectCategory(filename: string, mimeType: string): FileCategory {
  const ext = getExtension(filename);
  const mime = (mimeType || '').toLowerCase();

  if (
    mime.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'tiff', 'tif', 'avif', 'ico', 'heic'].includes(ext)
  ) {
    return 'image';
  }
  if (
    mime.startsWith('video/') ||
    ['mp4', 'mov', 'webm', 'avi', 'mkv', 'm4v', 'ogv'].includes(ext)
  ) {
    return 'video';
  }
  if (
    mime.startsWith('audio/') ||
    ['mp3', 'wav', 'flac', 'ogg', 'm4a', 'aac', 'opus', 'aiff'].includes(ext)
  ) {
    return 'audio';
  }
  if (mime === 'application/pdf' || ext === 'pdf') return 'pdf';
  if (
    ext === 'docx' ||
    ext === 'doc' ||
    mime.includes('wordprocessingml') ||
    mime === 'application/msword'
  ) {
    return 'docx';
  }
  if (
    ext === 'xlsx' ||
    ext === 'xls' ||
    ext === 'csv' ||
    mime.includes('spreadsheetml') ||
    mime === 'application/vnd.ms-excel'
  ) {
    return 'xlsx';
  }
  if (
    ext === 'pptx' ||
    ext === 'ppt' ||
    mime.includes('presentationml') ||
    mime === 'application/vnd.ms-powerpoint'
  ) {
    return 'pptx';
  }
  if (
    mime.startsWith('text/') ||
    [
      'txt', 'md', 'json', 'yaml', 'yml', 'xml', 'html', 'css', 'js', 'ts', 'tsx', 'jsx',
      'py', 'rs', 'go', 'java', 'c', 'cpp', 'h', 'sh', 'sql', 'log', 'ini', 'toml', 'srt', 'vtt',
    ].includes(ext)
  ) {
    return 'text';
  }
  if (
    ['zip', 'gz', 'tar', 'rar', '7z', 'bz2', 'xz'].includes(ext) ||
    mime.includes('zip') ||
    mime.includes('gzip')
  ) {
    return 'archive';
  }
  return 'unknown';
}

/** Detect binary file signature from magic bytes. */
export function detectMagicBytes(bytes: Uint8Array): { signature: string; hex: string; suggestedMime?: string } {
  const head = bytes.subarray(0, 16);
  const hex = Array.from(head)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');

  const match = (pattern: number[], offset = 0) =>
    bytes.length >= offset + pattern.length &&
    pattern.every((val, idx) => bytes[offset + idx] === val);

  if (match([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return { signature: 'PNG Image', hex, suggestedMime: 'image/png' };
  }
  if (match([0xff, 0xd8, 0xff])) {
    return { signature: 'JPEG Image', hex, suggestedMime: 'image/jpeg' };
  }
  if (match([0x47, 0x49, 0x46, 0x38])) {
    return { signature: 'GIF Image', hex, suggestedMime: 'image/gif' };
  }
  if (match([0x52, 0x49, 0x46, 0x46]) && match([0x57, 0x45, 0x42, 0x50], 8)) {
    return { signature: 'WebP Image', hex, suggestedMime: 'image/webp' };
  }
  if (match([0x42, 0x4d])) {
    return { signature: 'BMP Image', hex, suggestedMime: 'image/bmp' };
  }
  if (match([0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return { signature: 'PDF Document', hex, suggestedMime: 'application/pdf' };
  }
  if (match([0x50, 0x4b, 0x03, 0x04])) {
    return { signature: 'ZIP / Office Open XML Container', hex, suggestedMime: 'application/zip' };
  }
  if (match([0x1f, 0x8b])) {
    return { signature: 'GZIP Archive', hex, suggestedMime: 'application/gzip' };
  }
  if (match([0x52, 0x61, 0x72, 0x21])) {
    return { signature: 'RAR Archive', hex, suggestedMime: 'application/vnd.rar' };
  }
  if (match([0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c])) {
    return { signature: '7-Zip Archive', hex, suggestedMime: 'application/x-7z-compressed' };
  }
  if (match([0x49, 0x44, 0x33]) || match([0xff, 0xfb]) || match([0xff, 0xf3])) {
    return { signature: 'MP3 Audio', hex, suggestedMime: 'audio/mpeg' };
  }
  if (match([0x52, 0x49, 0x46, 0x46]) && match([0x57, 0x41, 0x56, 0x45], 8)) {
    return { signature: 'WAV Audio', hex, suggestedMime: 'audio/wav' };
  }
  if (match([0x66, 0x4c, 0x61, 0x43])) {
    return { signature: 'FLAC Audio', hex, suggestedMime: 'audio/flac' };
  }
  if (match([0x4f, 0x67, 0x67, 0x53])) {
    return { signature: 'Ogg Media Container', hex, suggestedMime: 'audio/ogg' };
  }
  if (match([0x1a, 0x45, 0xdf, 0xa3])) {
    return { signature: 'WebM / Matroska Video', hex, suggestedMime: 'video/webm' };
  }
  if (bytes.length >= 12 && match([0x66, 0x74, 0x79, 0x70], 4)) {
    return { signature: 'MP4 / QuickTime Media (ISOBMFF)', hex, suggestedMime: 'video/mp4' };
  }
  if (match([0x53, 0x51, 0x4c, 0x69, 0x74, 0x65])) {
    return { signature: 'SQLite Database', hex, suggestedMime: 'application/x-sqlite3' };
  }
  if (match([0x00, 0x61, 0x73, 0x6d])) {
    return { signature: 'WebAssembly Module', hex, suggestedMime: 'application/wasm' };
  }
  if (match([0x7f, 0x45, 0x4c, 0x46])) {
    return { signature: 'ELF Executable', hex };
  }
  if (match([0x4d, 0x5a])) {
    return { signature: 'Windows PE Executable', hex };
  }

  // Check if mostly printable UTF-8 text
  const sampleLen = Math.min(bytes.length, 512);
  let printable = 0;
  for (let i = 0; i < sampleLen; i += 1) {
    const b = bytes[i];
    if (b === 9 || b === 10 || b === 13 || (b >= 32 && b <= 126)) printable += 1;
  }
  if (sampleLen > 0 && printable / sampleLen > 0.9) {
    return { signature: 'Plain Text / UTF-8 Stream', hex, suggestedMime: 'text/plain' };
  }
  return { signature: 'Unrecognized Binary Format', hex };
}

/** Format bytes as compact human-readable size. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let val = bytes / 1024;
  let unit = 0;
  while (val >= 1024 && unit < units.length - 1) {
    val /= 1024;
    unit += 1;
  }
  return `${val < 10 ? val.toFixed(2) : val.toFixed(1)} ${units[unit]}`;
}

/** Estimate Shannon entropy (0–8 bits/byte) for binary inspection. */
export function estimateEntropy(bytes: Uint8Array): number {
  const sample = bytes.length > 65536 ? bytes.subarray(0, 65536) : bytes;
  if (sample.length === 0) return 0;
  const freq = new Float64Array(256);
  for (let i = 0; i < sample.length; i += 1) {
    freq[sample[i]] += 1;
  }
  let entropy = 0;
  for (let i = 0; i < 256; i += 1) {
    if (freq[i] === 0) continue;
    const p = freq[i] / sample.length;
    entropy -= p * Math.log2(p);
  }
  return Math.round(entropy * 100) / 100;
}

/** Derive AES-256-GCM key from passphrase using PBKDF2-SHA256. */
async function deriveAesKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    { name: 'PBKDF2' },
    false,
    ['deriveKey'],
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: KDF_ITERATIONS,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/** Encrypt chunk array with AES-256-GCM. */
export async function encryptChunks(chunks: VaultChunk[], password: string): Promise<EncryptionEnvelope> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(password, salt);
  const payload = new TextEncoder().encode(JSON.stringify(chunks));
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(payload),
  );
  return {
    algorithm: 'AES-256-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: KDF_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
  };
}

/** Decrypt AES-256-GCM envelope back to chunk array. */
export async function decryptChunks(envelope: EncryptionEnvelope, password: string): Promise<VaultChunk[]> {
  const salt = base64ToBytes(envelope.salt);
  const iv = base64ToBytes(envelope.iv);
  const cipher = base64ToBytes(envelope.ciphertext);
  const key = await deriveAesKey(password, salt);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(cipher),
  );
  const text = new TextDecoder().decode(plainBuf);
  return JSON.parse(text) as VaultChunk[];
}

export interface BuildArchiveOptions {
  filename: string;
  mimeType: string;
  lastModified?: number;
  compression?: 'gzip' | 'none';
  chunkSize?: number;
  password?: string;
  onProgress?: (percent: number, stage: string) => void;
  shouldCancel?: () => boolean;
}

/** Build lossless Layer A + header from raw file bytes. */
export async function buildLosslessArchive(
  bytes: Uint8Array,
  options: BuildArchiveOptions,
): Promise<{ header: VaultHeader; layerA: VaultLayerA }> {
  const compression = options.compression ?? 'gzip';
  const chunkSize = options.chunkSize ?? DEFAULT_CHUNK_SIZE;
  const report = options.onProgress ?? (() => {});

  const checkCancel = () => {
    if (options.shouldCancel?.()) {
      throw new Error('CANCELLED');
    }
  };

  report(8, 'Computing source SHA-256 checksum');
  const originalSha = await sha256Hex(bytes);
  checkCancel();

  report(24, compression === 'gzip' ? 'Compressing payload with gzip' : 'Preparing raw payload');
  const compressedBytes = compression === 'gzip' ? gzip(bytes, { level: 6 }) : bytes;
  const effectiveCompression: 'gzip' | 'none' =
    compression === 'gzip' && compressedBytes.length < bytes.length * 0.99 ? 'gzip' : 'none';
  const finalBytes = effectiveCompression === 'gzip' ? compressedBytes : bytes;
  const compressedSha = await sha256Hex(finalBytes);
  checkCancel();

  report(45, 'Encoding Base64 stream into numbered chunks');
  const b64 = bytesToBase64(finalBytes);
  const totalChunks = Math.max(1, Math.ceil(b64.length / chunkSize));
  const chunks: VaultChunk[] = [];

  for (let i = 0; i < totalChunks; i += 1) {
    checkCancel();
    const slice = b64.slice(i * chunkSize, (i + 1) * chunkSize);
    const chunkSha = await sha256Hex(slice);
    chunks.push({
      index: i,
      length: slice.length,
      sha256: chunkSha,
      data: slice,
    });
    const pct = 45 + Math.round(((i + 1) / totalChunks) * 35);
    report(pct, `Checksumming chunk ${i + 1} of ${totalChunks}`);
  }

  let encryption: EncryptionEnvelope | undefined;
  let storedChunks = chunks;
  if (options.password && options.password.length > 0) {
    report(84, 'Encrypting archive with AES-256-GCM');
    encryption = await encryptChunks(chunks, options.password);
    storedChunks = [];
  }

  const nowIso = new Date().toISOString();
  const lastModIso = options.lastModified ? new Date(options.lastModified).toISOString() : nowIso;
  const ext = getExtension(options.filename);
  const mime = options.mimeType || detectMagicBytes(bytes).suggestedMime || 'application/octet-stream';
  const category = detectCategory(options.filename, mime);

  const header: VaultHeader = {
    format: 'textvault-package',
    schemaVersion: '1.0.0',
    appVersion: APP_VERSION,
    createdAt: nowIso,
    filename: options.filename,
    extension: ext,
    mimeType: mime,
    category,
    sizeBytes: bytes.length,
    lastModified: lastModIso,
    compression: effectiveCompression,
    compressedSizeBytes: finalBytes.length,
    encoding: 'base64',
    chunkSize,
    chunkCount: totalChunks,
    sha256: originalSha,
    compressedSha256: compressedSha,
    encrypted: Boolean(encryption),
  };

  const layerA: VaultLayerA = {
    type: 'lossless-archive',
    compression: effectiveCompression,
    originalSizeBytes: bytes.length,
    compressedSizeBytes: finalBytes.length,
    sha256: originalSha,
    chunkCount: totalChunks,
    chunks: storedChunks,
    ...(encryption ? { encryption } : {}),
  };

  report(90, 'Archive layer finalized');
  return { header, layerA };
}

/** Combine Layer A & Layer B into a complete VaultPackage. */
export function assemblePackage(header: VaultHeader, layerA: VaultLayerA, layerB: VaultLayerB): VaultPackage {
  return { header, layerA, layerB };
}

/** Serialize package to JSON, YAML, Markdown, or plain TXT. Uses compact JSON for large files (>1 MB) to reduce memory overhead. */
export function serializePackage(pkg: VaultPackage, format: OutputFormat): string {
  const isLarge = pkg.header.sizeBytes > 1_000_000 || (pkg.header.compressedSizeBytes || 0) > 1_000_000;
  switch (format) {
    case 'json':
      return isLarge ? JSON.stringify(pkg) : JSON.stringify(pkg, null, 2);
    case 'yaml':
      return yamlDump(pkg, { lineWidth: 100, noRefs: true });
    case 'markdown': {
      const h = pkg.header;
      const lines: string[] = [
        `# TextVault Package: ${h.filename}`,
        '',
        '## Metadata Header',
        '',
        `- **Format**: ${h.format} (${h.schemaVersion})`,
        `- **Filename**: ${h.filename}`,
        `- **MIME Type**: ${h.mimeType}`,
        `- **Category**: ${h.category}`,
        `- **Original Size**: ${formatBytes(h.sizeBytes)} (${h.sizeBytes} bytes)`,
        `- **Compressed Size**: ${formatBytes(h.compressedSizeBytes)} (${h.compression})`,
        `- **SHA-256**: \`${h.sha256}\``,
        `- **Chunks**: ${h.chunkCount}`,
        `- **Encrypted**: ${h.encrypted ? 'AES-256-GCM' : 'No'}`,
        '',
        '## Layer B: Extracted Content',
        '',
        pkg.layerB.summary,
        '',
        '```json',
        JSON.stringify(pkg.layerB, null, 2),
        '```',
      ];
      if (pkg.layerA) {
        lines.push(
          '',
          '## Layer A: Lossless Archive',
          '',
          '```json',
          isLarge ? JSON.stringify(pkg.layerA) : JSON.stringify(pkg.layerA, null, 2),
          '```',
        );
      }
      return lines.join('\n');
    }
    case 'txt': {
      const h = pkg.header;
      const out: string[] = [
        '===== TEXTVAULT PACKAGE BEGIN =====',
        `HEADER: ${JSON.stringify(h)}`,
        `LAYER_B: ${JSON.stringify(pkg.layerB)}`,
      ];
      if (pkg.layerA?.encryption) {
        out.push(`LAYER_A_ENCRYPTED: ${JSON.stringify(pkg.layerA.encryption)}`);
      } else if (pkg.layerA) {
        for (const chunk of pkg.layerA.chunks) {
          out.push(`CHUNK ${chunk.index}/${h.chunkCount} LEN=${chunk.length} SHA256=${chunk.sha256}`);
          out.push(chunk.data);
          out.push(`END_CHUNK ${chunk.index}`);
        }
      }
      out.push('===== TEXTVAULT PACKAGE END =====');
      return out.join('\n');
    }
  }
}

/** Auto-detect format and parse serialized text back into a VaultPackage (or Layer B-only payload). */
export function parsePackageText(rawInput: string): { pkg: VaultPackage | null; format: OutputFormat | 'unknown'; error?: string } {
  const input = rawInput.trim();
  if (!input) {
    return { pkg: null, format: 'unknown', error: 'Paste a TextVault package or upload a .json / .txt / .yaml / .md file.' };
  }

  // 1. Plain TXT format markers
  if (input.includes('===== TEXTVAULT PACKAGE BEGIN =====')) {
    try {
      const headerMatch = input.match(/^HEADER:\s*(.+)$/m);
      if (!headerMatch) {
        return { pkg: null, format: 'txt', error: 'Missing HEADER line in TextVault TXT package. Make sure you copied the full text starting from BEGIN.' };
      }
      const header = JSON.parse(headerMatch[1]) as VaultHeader;
      const layerBMatch = input.match(/^LAYER_B:\s*(.+)$/m);
      const layerB = layerBMatch
        ? (JSON.parse(layerBMatch[1]) as VaultLayerB)
        : ({
            type: 'extracted-content',
            category: header.category,
            summary: `Restored metadata for ${header.filename}`,
            extractedAt: header.createdAt,
            aiEnhanced: false,
            details: { magicBytesHex: '', detectedSignature: header.mimeType, hexPreview: '', extractableStrings: [], entropyEstimate: 0, source: 'local' },
          } as VaultLayerB);

      const encMatch = input.match(/^LAYER_A_ENCRYPTED:\s*(.+)$/m);
      if (encMatch) {
        const encryption = JSON.parse(encMatch[1]) as EncryptionEnvelope;
        return {
          format: 'txt',
          pkg: {
            header,
            layerA: {
              type: 'lossless-archive',
              compression: header.compression,
              originalSizeBytes: header.sizeBytes,
              compressedSizeBytes: header.compressedSizeBytes,
              sha256: header.sha256,
              chunkCount: header.chunkCount,
              chunks: [],
              encryption,
            },
            layerB,
          },
        };
      }

      const chunks: VaultChunk[] = [];
      let cursor = 0;
      while (cursor < input.length) {
        const chunkStart = input.indexOf('CHUNK ', cursor);
        if (chunkStart < 0) break;
        const headerEnd = input.indexOf('\n', chunkStart);
        if (headerEnd < 0) break;
        const headerLine = input.slice(chunkStart, headerEnd).replace(/\r$/, '');
        const hm = headerLine.match(/^CHUNK\s+(\d+)\/(\d+)\s+LEN=(\d+)\s+SHA256=([a-fA-F0-9]+)$/);
        if (!hm) {
          cursor = headerEnd + 1;
          continue;
        }
        const idxStr = hm[1];
        const endMarker = `END_CHUNK ${idxStr}`;
        const endMarkerPos = input.indexOf(endMarker, headerEnd + 1);
        if (endMarkerPos < 0) break;
        const rawData = input.slice(headerEnd + 1, endMarkerPos);
        const data = /\s/.test(rawData) ? rawData.replace(/\s+/g, '') : rawData;
        chunks.push({
          index: Number(idxStr),
          length: Number(hm[3]),
          sha256: hm[4].toLowerCase(),
          data,
        });
        cursor = endMarkerPos + endMarker.length;
      }

      return {
        format: 'txt',
        pkg: {
          header,
          layerA: {
            type: 'lossless-archive',
            compression: header.compression,
            originalSizeBytes: header.sizeBytes,
            compressedSizeBytes: header.compressedSizeBytes,
            sha256: header.sha256,
            chunkCount: header.chunkCount,
            chunks,
          },
          layerB,
        },
      };
    } catch (err) {
      return {
        pkg: null,
        format: 'txt',
        error: `Could not parse TextVault TXT package: ${err instanceof Error ? err.message : 'invalid structure'}. Check for truncated lines.`,
      };
    }
  }

  // 2. Markdown embedded JSON fences
  if (input.startsWith('# TextVault Package:') || input.includes('## Layer A: Lossless Archive')) {
    try {
      const blocks = Array.from(input.matchAll(/```json\s*([\s\S]*?)```/g)).map((m) => m[1]);
      let layerB: VaultLayerB | undefined;
      let layerA: VaultLayerA | undefined;
      for (const block of blocks) {
        const parsed = JSON.parse(block);
        if (parsed?.type === 'extracted-content') layerB = parsed;
        if (parsed?.type === 'lossless-archive') layerA = parsed;
      }
      const filenameMatch = input.match(/^# TextVault Package:\s*(.+)$/m);
      const shaMatch = input.match(/\*\*SHA-256\*\*:\s*`([a-fA-F0-9]+)`/);
      const mimeMatch = input.match(/\*\*MIME Type\*\*:\s*(.+)/);
      const sizeMatch = input.match(/\((\d+)\s+bytes\)/);
      const chunksMatch = input.match(/\*\*Chunks\*\*:\s*(\d+)/);
      const compMatch = input.match(/\*\*Compressed Size\*\*:\s*[^()]*\((gzip|none)\)/);

      if (!layerB && !layerA) {
        return { pkg: null, format: 'markdown', error: 'Markdown package is missing both Layer A and Layer B JSON blocks.' };
      }

      const filename = filenameMatch?.[1]?.trim() || 'restored-file.bin';
      const mimeType = mimeMatch?.[1]?.trim() || 'application/octet-stream';
      const header: VaultHeader = {
        format: 'textvault-package',
        schemaVersion: '1.0.0',
        appVersion: APP_VERSION,
        createdAt: layerB?.extractedAt || new Date().toISOString(),
        filename,
        extension: getExtension(filename),
        mimeType,
        category: layerB?.category || detectCategory(filename, mimeType),
        sizeBytes: Number(sizeMatch?.[1] || layerA?.originalSizeBytes || 0),
        lastModified: new Date().toISOString(),
        compression: (compMatch?.[1] as 'gzip' | 'none') || layerA?.compression || 'none',
        compressedSizeBytes: layerA?.compressedSizeBytes || 0,
        encoding: 'base64',
        chunkSize: DEFAULT_CHUNK_SIZE,
        chunkCount: Number(chunksMatch?.[1] || layerA?.chunkCount || 0),
        sha256: shaMatch?.[1]?.toLowerCase() || layerA?.sha256 || '',
        compressedSha256: '',
        encrypted: Boolean(layerA?.encryption),
      };
      return {
        format: 'markdown',
        pkg: {
          header,
          ...(layerA ? { layerA } : {}),
          layerB: layerB || {
            type: 'extracted-content',
            category: header.category,
            summary: `Archive package for ${filename}`,
            extractedAt: header.createdAt,
            aiEnhanced: false,
            details: { magicBytesHex: '', detectedSignature: mimeType, hexPreview: '', extractableStrings: [], entropyEstimate: 0, source: 'local' },
          },
        },
      };
    } catch (err) {
      return {
        pkg: null,
        format: 'markdown',
        error: `Could not parse Markdown package: ${err instanceof Error ? err.message : 'malformed JSON fence'}.`,
      };
    }
  }

  // 3. JSON format (default)
  if (input.startsWith('{')) {
    try {
      const parsed = JSON.parse(input) as Partial<VaultPackage> & { type?: string };
      if (parsed?.header?.format === 'textvault-package') {
        return { pkg: parsed as VaultPackage, format: 'json' };
      }
      // Support pasting standalone Layer B extracted content JSON
      if (parsed?.type === 'extracted-content' || (parsed?.layerB && !parsed?.layerA)) {
        const lb = (parsed.layerB ?? parsed) as VaultLayerB;
        const syntheticHeader: VaultHeader = parsed.header ?? {
          format: 'textvault-package',
          schemaVersion: '1.0.0',
          appVersion: APP_VERSION,
          createdAt: lb.extractedAt || new Date().toISOString(),
          filename: `rebuilt-${lb.category}.${lb.category === 'audio' || lb.category === 'video' ? 'srt' : 'txt'}`,
          extension: lb.category === 'audio' || lb.category === 'video' ? 'srt' : 'txt',
          mimeType: 'text/plain',
          category: lb.category || 'text',
          sizeBytes: 0,
          lastModified: new Date().toISOString(),
          compression: 'none',
          compressedSizeBytes: 0,
          encoding: 'base64',
          chunkSize: DEFAULT_CHUNK_SIZE,
          chunkCount: 0,
          sha256: '',
          compressedSha256: '',
          encrypted: false,
        };
        return { pkg: { header: syntheticHeader, layerB: lb }, format: 'json' };
      }
      return {
        pkg: null,
        format: 'json',
        error: 'Valid JSON detected, but it does not contain a TextVault header or Layer B extracted-content block.',
      };
    } catch (err) {
      return {
        pkg: null,
        format: 'json',
        error: `Invalid JSON syntax: ${err instanceof Error ? err.message : 'unexpected token'}. Check for missing braces or trailing text.`,
      };
    }
  }

  // 4. YAML format
  if (input.includes('format: textvault-package') || input.includes('layerA:') || input.includes('layerB:')) {
    try {
      const parsed = yamlLoad(input) as Partial<VaultPackage>;
      if (parsed?.header?.format === 'textvault-package') {
        return { pkg: parsed as VaultPackage, format: 'yaml' };
      }
      return { pkg: null, format: 'yaml', error: 'YAML parsed, but missing header.format: "textvault-package".' };
    } catch (err) {
      return {
        pkg: null,
        format: 'yaml',
        error: `Invalid YAML syntax: ${err instanceof Error ? err.message : 'parse error'}.`,
      };
    }
  }

  return {
    pkg: null,
    format: 'unknown',
    error: 'Unrecognized text format. Supported inputs: TextVault JSON, YAML, Markdown (.md), or plain TXT packages.',
  };
}

/** Verify every chunk checksum and reconstruct raw original bytes if intact. */
export async function verifyAndRestore(
  pkg: VaultPackage,
  detectedFormat: OutputFormat | 'unknown',
  password?: string,
  onProgress?: (percent: number, stage: string) => void,
): Promise<{ bytes: Uint8Array | null; report: VerificationReport }> {
  const reportFn = onProgress ?? (() => {});
  const h = pkg.header;
  const headerValid = Boolean(h && h.format === 'textvault-package' && h.filename);

  // Content-only fallback mode
  if (!pkg.layerA) {
    return {
      bytes: null,
      report: {
        valid: false,
        mode: 'content-only',
        headerValid,
        wholeFileMatch: false,
        expectedSha256: h?.sha256 || undefined,
        chunkCountExpected: h?.chunkCount || 0,
        chunkCountFound: 0,
        validChunkIndices: [],
        chunkIssues: [],
        detectedFormat,
        guidance: [
          'Layer A (the lossless binary archive) is missing from this package.',
          'You can still use "Rebuild from Content" below to export an approximate PDF, DOCX, SRT subtitle, or Markdown file from Layer B.',
        ],
      },
    };
  }

  let chunks = pkg.layerA.chunks || [];

  // Handle encrypted envelope
  if (pkg.layerA.encryption) {
    if (!password) {
      return {
        bytes: null,
        report: {
          valid: false,
          mode: 'encrypted',
          headerValid,
          wholeFileMatch: false,
          expectedSha256: h.sha256,
          chunkCountExpected: h.chunkCount,
          chunkCountFound: 0,
          validChunkIndices: [],
          chunkIssues: [],
          detectedFormat,
          guidance: ['This archive is encrypted with AES-256-GCM. Enter the password to unlock and verify the chunks.'],
        },
      };
    }
    try {
      reportFn(20, 'Decrypting AES-256-GCM archive');
      chunks = await decryptChunks(pkg.layerA.encryption, password);
    } catch {
      return {
        bytes: null,
        report: {
          valid: false,
          mode: 'encrypted',
          headerValid,
          wholeFileMatch: false,
          expectedSha256: h.sha256,
          chunkCountExpected: h.chunkCount,
          chunkCountFound: 0,
          validChunkIndices: [],
          chunkIssues: [],
          detectedFormat,
          guidance: ['Incorrect password or damaged ciphertext. Double-check capitalization and try again.'],
        },
      };
    }
  }

  const expectedCount = h.chunkCount || pkg.layerA.chunkCount || chunks.length;
  const issues: ChunkIssue[] = [];
  const validIndices: number[] = [];
  const byIndex = new Map<number, VaultChunk>();

  for (const chunk of chunks) {
    if (byIndex.has(chunk.index)) {
      issues.push({
        index: chunk.index,
        kind: 'duplicate',
        message: `Duplicate chunk #${chunk.index} found; keeping first copy.`,
      });
      continue;
    }
    byIndex.set(chunk.index, chunk);
  }

  for (let i = 0; i < expectedCount; i += 1) {
    const chunk = byIndex.get(i);
    if (!chunk) {
      issues.push({
        index: i,
        kind: 'missing',
        message: `Chunk #${i} is missing from the package.`,
      });
      continue;
    }
    const actualSha = await sha256Hex(chunk.data);
    if (chunk.length && chunk.data.length !== chunk.length) {
      issues.push({
        index: i,
        kind: 'length-mismatch',
        expectedSha256: chunk.sha256,
        actualSha256: actualSha,
        message: `Chunk #${i} length is ${chunk.data.length} chars (expected ${chunk.length}).`,
      });
    } else if (chunk.sha256 && actualSha !== chunk.sha256.toLowerCase()) {
      issues.push({
        index: i,
        kind: 'corrupted',
        expectedSha256: chunk.sha256,
        actualSha256: actualSha,
        message: `Chunk #${i} checksum mismatch (bits altered during copy or transfer).`,
      });
    } else {
      validIndices.push(i);
    }
    reportFn(25 + Math.round(((i + 1) / Math.max(1, expectedCount)) * 45), `Verified chunk ${i + 1} of ${expectedCount}`);
    // Yield periodically on large multi-chunk archives so mobile browsers stay responsive.
    if (i > 0 && i % 16 === 0 && typeof setTimeout === 'function') {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  if (issues.some((x) => x.kind !== 'duplicate')) {
    const missing = issues.filter((x) => x.kind === 'missing').map((x) => `#${x.index}`);
    const corrupted = issues.filter((x) => x.kind === 'corrupted' || x.kind === 'length-mismatch').map((x) => `#${x.index}`);
    const guidance: string[] = [];
    if (missing.length > 0) {
      guidance.push(`Re-copy the missing chunk(s) (${missing.join(', ')}) from the original package file.`);
    }
    if (corrupted.length > 0) {
      guidance.push(`Replace the corrupted chunk(s) (${corrupted.join(', ')}) — whitespace or character edits broke their SHA-256 signature.`);
    }
    guidance.push('If the original archive cannot be recovered, use "Rebuild from Content" to generate an approximate file from Layer B.');
    return {
      bytes: null,
      report: {
        valid: false,
        mode: 'damaged',
        headerValid,
        wholeFileMatch: false,
        expectedSha256: h.sha256,
        chunkCountExpected: expectedCount,
        chunkCountFound: byIndex.size,
        validChunkIndices: validIndices,
        chunkIssues: issues,
        detectedFormat,
        guidance,
      },
    };
  }

  try {
    reportFn(78, 'Reassembling Base64 payload');
    const orderedB64 = Array.from({ length: expectedCount }, (_, i) => byIndex.get(i)!.data).join('');
    const packedBytes = base64ToBytes(orderedB64);

    reportFn(88, pkg.layerA.compression === 'gzip' ? 'Decompressing gzip stream' : 'Reading raw bytes');
    const restoredBytes = pkg.layerA.compression === 'gzip' ? ungzip(packedBytes) : packedBytes;

    reportFn(95, 'Verifying whole-file SHA-256 checksum');
    const actualFullSha = await sha256Hex(restoredBytes);
    const wholeMatch = !h.sha256 || actualFullSha === h.sha256.toLowerCase();

    return {
      bytes: restoredBytes,
      report: {
        valid: wholeMatch,
        mode: wholeMatch ? 'exact' : 'damaged',
        headerValid,
        wholeFileMatch: wholeMatch,
        expectedSha256: h.sha256,
        actualSha256: actualFullSha,
        chunkCountExpected: expectedCount,
        chunkCountFound: byIndex.size,
        validChunkIndices: validIndices,
        chunkIssues: issues,
        detectedFormat,
        guidance: wholeMatch
          ? ['All chunk checksums and the whole-file SHA-256 match identically. Ready to download.']
          : ['Chunks passed individually, but the decompressed file SHA-256 did not match the header. Re-export the source package.'],
      },
    };
  } catch (err) {
    return {
      bytes: null,
      report: {
        valid: false,
        mode: 'damaged',
        headerValid,
        wholeFileMatch: false,
        expectedSha256: h.sha256,
        chunkCountExpected: expectedCount,
        chunkCountFound: byIndex.size,
        validChunkIndices: validIndices,
        chunkIssues: [
          ...issues,
          {
            index: -1,
            kind: 'corrupted',
            message: `Failed to decode or decompress payload: ${err instanceof Error ? err.message : 'corrupt stream'}.`,
          },
        ],
        detectedFormat,
        guidance: ['The Base64 or gzip stream could not be decoded. Verify that the full file was uploaded without truncation.'],
      },
    };
  }
}

/** Estimate output size and approximate conversion time in milliseconds before running. */
export function estimateConversion(sizeBytes: number, compression: 'gzip' | 'none', chunkSize = DEFAULT_CHUNK_SIZE) {
  const estCompressed = compression === 'gzip' ? Math.round(sizeBytes * 0.72) : sizeBytes;
  const estBase64 = Math.ceil(estCompressed / 3) * 4;
  const estChunks = Math.max(1, Math.ceil(estBase64 / chunkSize));
  const estJsonBytes = estBase64 + estChunks * 140 + 1800;
  const estSeconds = Math.max(0.2, Math.round((sizeBytes / (18 * 1024 * 1024)) * 10) / 10);
  return {
    estimatedTextBytes: estJsonBytes,
    estimatedChunks: estChunks,
    estimatedSeconds: estSeconds,
  };
}
