import { gzip, ungzip } from 'pako';

/** Safely obtain a standalone ArrayBuffer from any Uint8Array slice (zero `as ArrayBuffer` casts). */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

/** Central safe Blob download helper that revokes object URLs after the browser starts reading. */
export function downloadBlob(bytes: Uint8Array | BlobPart, filename: string, mimeType: string): void {
  const part: BlobPart = bytes instanceof Uint8Array ? toArrayBuffer(bytes) : bytes;
  const blob = new Blob([part], { type: mimeType || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}

/** Convert arbitrary-length Uint8Array to standard Base64 without call-stack overflow. */
export function bytesToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, i + CHUNK);
    let seg = '';
    for (let j = 0; j < slice.length; j += 1) {
      seg += String.fromCharCode(slice[j]);
    }
    parts.push(seg);
  }
  return btoa(parts.join(''));
}

/** Decode standard or URL-safe Base64 string into Uint8Array. */
export function base64ToBytes(input: string): Uint8Array {
  let cleaned = /\s/.test(input) ? input.replace(/\s+/g, '') : input;
  // Convert URL-safe alphabet (- _) to standard (+ /)
  if (cleaned.includes('-') || cleaned.includes('_')) {
    cleaned = cleaned.replace(/-/g, '+').replace(/_/g, '/');
  }
  // Restore missing '=' padding
  const padNeeded = cleaned.length % 4;
  if (padNeeded === 2) cleaned += '==';
  else if (padNeeded === 3) cleaned += '=';
  else if (padNeeded === 1) throw new Error('Invalid Base64 length.');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Encode arbitrary UTF-8 string into URL-safe Base64URL without deprecated escape/unescape. */
export function utf8ToBase64Url(text: string): string {
  const utf8 = new TextEncoder().encode(text);
  return bytesToBase64(utf8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Decode URL-safe Base64URL back into a UTF-8 string without deprecated escape/unescape. */
export function base64UrlToUtf8(b64url: string): string {
  const bytes = base64ToBytes(b64url);
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

/** Compress text with gzip and encode as Base64URL for compact shareable links. */
export function encodeSharePayload(text: string): { encoded: string; compressedBytes: number; originalBytes: number } {
  const raw = new TextEncoder().encode(text);
  const packed = gzip(raw, { level: 6 });
  const encoded = 'z.' + bytesToBase64(packed).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return {
    encoded,
    compressedBytes: packed.byteLength,
    originalBytes: raw.byteLength,
  };
}

/** Decode a shareable link hash payload (supports compressed 'z.' prefix and plain UTF-8 base64url). */
export function decodeSharePayload(encoded: string): string {
  if (encoded.startsWith('z.')) {
    const packed = base64ToBytes(encoded.slice(2));
    const raw = ungzip(packed);
    return new TextDecoder('utf-8').decode(raw);
  }
  return base64UrlToUtf8(encoded);
}

/** Create a safe temporary Object URL from bytes. Caller must revoke on cleanup. */
export function createBytesObjectUrl(bytes: Uint8Array, mimeType: string): string {
  const blob = new Blob([toArrayBuffer(bytes)], { type: mimeType || 'application/octet-stream' });
  return URL.createObjectURL(blob);
}

/** Check if a dynamic URL uses a safe http/https scheme. */
export function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}
