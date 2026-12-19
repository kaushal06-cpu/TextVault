export interface IntegrityResult {
  ok: boolean;
  truncated: boolean;
  formatLabel?: string;
  dimensions?: { width: number; height: number };
  warnings: string[];
  /** Hint when the raw input length matches a common chat/clipboard truncation boundary. */
  cutoffHint?: string;
}

const COMMON_CUTOFF_LENGTHS = new Set([
  32_000,
  32_768,
  64_000,
  65_535,
  65_536,
  100_000,
  128_000,
  131_072,
  200_000,
  250_000,
  256_000,
  262_144,
  500_000,
  512_000,
  1_000_000,
]);

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readUint32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset + 3] << 24) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 1] << 8) |
      bytes[offset]) >>>
    0
  );
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  const end = Math.min(bytes.length, start + len);
  for (let i = start; i < end; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function matchBytes(bytes: Uint8Array, pattern: number[], offset = 0): boolean {
  if (bytes.length < offset + pattern.length) return false;
  for (let i = 0; i < pattern.length; i += 1) {
    if (bytes[offset + i] !== pattern[i]) return false;
  }
  return true;
}

function checkPngIntegrity(bytes: Uint8Array): IntegrityResult {
  const warnings: string[] = [];
  let dimensions: { width: number; height: number } | undefined;

  if (bytes.length < 24) {
    return {
      ok: false,
      truncated: true,
      formatLabel: 'PNG image',
      warnings: [`PNG data is only ${bytes.length} bytes — header is incomplete or truncated.`],
    };
  }

  let offset = 8;
  let hasIend = false;
  let truncatedChunk = false;
  let lastChunkType = '';
  let lastExpectedEnd = offset;

  while (offset + 8 <= bytes.length) {
    const chunkLen = readUint32BE(bytes, offset);
    const chunkType = readAscii(bytes, offset + 4, 4);
    lastChunkType = chunkType;
    const chunkEnd = offset + 12 + chunkLen;
    lastExpectedEnd = chunkEnd;

    if (chunkType === 'IHDR' && chunkLen >= 8 && offset + 16 <= bytes.length) {
      const width = readUint32BE(bytes, offset + 8);
      const height = readUint32BE(bytes, offset + 12);
      if (width > 0 && height > 0) {
        dimensions = { width, height };
      }
    }

    if (chunkEnd > bytes.length) {
      truncatedChunk = true;
      break;
    }

    if (chunkType === 'IEND') {
      hasIend = true;
      break;
    }

    offset = chunkEnd;
  }

  if (!hasIend) {
    const dimText = dimensions ? ` (${dimensions.width}×${dimensions.height} px)` : '';
    if (truncatedChunk) {
      warnings.push(
        `Truncated PNG image${dimText}: cut off inside "${lastChunkType}" chunk at byte ${bytes.length.toLocaleString()} (expected at least ${lastExpectedEnd.toLocaleString()} bytes) and missing the IEND end marker.`,
      );
    } else {
      warnings.push(
        `Incomplete PNG image${dimText}: missing the required IEND end marker after ${bytes.length.toLocaleString()} bytes.`,
      );
    }
    return {
      ok: false,
      truncated: true,
      formatLabel: 'PNG image',
      dimensions,
      warnings,
    };
  }

  return { ok: true, truncated: false, formatLabel: 'PNG image', dimensions, warnings: [] };
}

function checkJpegIntegrity(bytes: Uint8Array): IntegrityResult {
  if (bytes.length < 4) {
    return {
      ok: false,
      truncated: true,
      formatLabel: 'JPEG image',
      warnings: [`JPEG data is only ${bytes.length} bytes — image is incomplete.`],
    };
  }
  // Check trailing window for FF D9 (some files have trailing padding bytes)
  const searchStart = Math.max(2, bytes.length - 64);
  let hasEoi = false;
  for (let i = bytes.length - 2; i >= searchStart; i -= 1) {
    if (bytes[i] === 0xff && bytes[i + 1] === 0xd9) {
      hasEoi = true;
      break;
    }
  }
  if (!hasEoi) {
    return {
      ok: false,
      truncated: true,
      formatLabel: 'JPEG image',
      warnings: [
        `Truncated JPEG image: missing the EOI (FF D9) end marker after ${bytes.length.toLocaleString()} bytes. Only the top portion of the image may render.`,
      ],
    };
  }
  return { ok: true, truncated: false, formatLabel: 'JPEG image', warnings: [] };
}

function checkGifIntegrity(bytes: Uint8Array): IntegrityResult {
  if (bytes.length < 14) {
    return {
      ok: false,
      truncated: true,
      formatLabel: 'GIF image',
      warnings: ['GIF data is truncated before the header finished.'],
    };
  }
  const hasTrailer = bytes[bytes.length - 1] === 0x3b;
  if (!hasTrailer) {
    return {
      ok: false,
      truncated: true,
      formatLabel: 'GIF image',
      warnings: ['Truncated GIF image: missing the 0x3B trailer byte at the end of the file.'],
    };
  }
  return { ok: true, truncated: false, formatLabel: 'GIF image', warnings: [] };
}

function checkWebpIntegrity(bytes: Uint8Array): IntegrityResult {
  if (bytes.length < 12) {
    return {
      ok: false,
      truncated: true,
      formatLabel: 'WebP image',
      warnings: ['WebP header is incomplete.'],
    };
  }
  const declaredSize = readUint32LE(bytes, 4) + 8;
  if (declaredSize > bytes.length) {
    return {
      ok: false,
      truncated: true,
      formatLabel: 'WebP image',
      warnings: [
        `Truncated WebP image: header expects ${declaredSize.toLocaleString()} bytes, but only ${bytes.length.toLocaleString()} bytes are present.`,
      ],
    };
  }
  return { ok: true, truncated: false, formatLabel: 'WebP image', warnings: [] };
}

function checkPdfIntegrity(bytes: Uint8Array): IntegrityResult {
  const tailLen = Math.min(bytes.length, 2048);
  const tail = readAscii(bytes, bytes.length - tailLen, tailLen);
  if (!tail.includes('%%EOF')) {
    return {
      ok: false,
      truncated: true,
      formatLabel: 'PDF document',
      warnings: ['Truncated PDF document: missing the %%EOF end marker near the end of the file.'],
    };
  }
  return { ok: true, truncated: false, formatLabel: 'PDF document', warnings: [] };
}

function checkZipIntegrity(bytes: Uint8Array): IntegrityResult {
  if (bytes.length < 22) {
    return {
      ok: false,
      truncated: true,
      formatLabel: 'ZIP container',
      warnings: ['ZIP / Office file is truncated before the end-of-central-directory record.'],
    };
  }
  const searchStart = Math.max(0, bytes.length - 65558);
  let hasEocd = false;
  for (let i = bytes.length - 22; i >= searchStart; i -= 1) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x05 &&
      bytes[i + 3] === 0x06
    ) {
      hasEocd = true;
      break;
    }
  }
  if (!hasEocd) {
    return {
      ok: false,
      truncated: true,
      formatLabel: 'ZIP container',
      warnings: ['Truncated ZIP / Office archive: missing the end-of-central-directory (EOCD) record.'],
    };
  }
  return { ok: true, truncated: false, formatLabel: 'ZIP container', warnings: [] };
}

function checkMp4Integrity(bytes: Uint8Array): IntegrityResult {
  const warnings: string[] = [];
  if (bytes.length < 16) {
    return {
      ok: false,
      truncated: true,
      formatLabel: 'MP4 video',
      warnings: ['MP4 data is too short to contain valid container boxes.'],
    };
  }

  let offset = 0;
  let hasMoov = false;
  let hasMdat = false;
  let truncated = false;
  let badBox = '';
  let expectedEnd = 0;

  while (offset + 8 <= bytes.length) {
    let size = readUint32BE(bytes, offset);
    const boxType = readAscii(bytes, offset + 4, 4);

    if (size === 1) {
      // 64-bit extended size (read lower 32 bits safely if upper is 0)
      if (offset + 16 > bytes.length) {
        truncated = true;
        badBox = boxType;
        expectedEnd = offset + 16;
        break;
      }
      const hi = readUint32BE(bytes, offset + 8);
      const lo = readUint32BE(bytes, offset + 12);
      size = hi * 0x100000000 + lo;
    } else if (size === 0) {
      // Box extends to EOF
      if (boxType === 'moov') hasMoov = true;
      if (boxType === 'mdat') hasMdat = true;
      break;
    }

    if (size < 8) {
      // Corrupted box size
      warnings.push(`Invalid MP4 box size (${size}) in "${boxType}" at byte ${offset.toLocaleString()}.`);
      return { ok: false, truncated: true, formatLabel: 'MP4 video', warnings };
    }

    if (offset + size > bytes.length) {
      truncated = true;
      badBox = boxType;
      expectedEnd = offset + size;
      if (boxType === 'moov') hasMoov = true;
      if (boxType === 'mdat') hasMdat = true;
      break;
    }

    if (boxType === 'moov') hasMoov = true;
    if (boxType === 'mdat') hasMdat = true;
    offset += size;
  }

  if (truncated) {
    warnings.push(
      `Truncated MP4 video: "${badBox}" box ends at byte ${expectedEnd.toLocaleString()}, but only ${bytes.length.toLocaleString()} bytes are present.`,
    );
  }
  if (!hasMoov) {
    warnings.push(
      'Missing MP4 "moov" index atom. Browsers cannot play this video until the complete file is restored.',
    );
  } else if (!hasMdat && !truncated) {
    warnings.push('No MP4 "mdat" media stream atom found in this file.');
  }

  const isTruncated = truncated || !hasMoov;
  return {
    ok: warnings.length === 0,
    truncated: isTruncated,
    formatLabel: 'MP4 video',
    warnings,
  };
}

/** Check binary integrity of restored/decoded bytes for common image, media, and document formats. */
export function checkBinaryIntegrity(
  bytes: Uint8Array,
  mimeType?: string,
  sourceTextLength?: number,
): IntegrityResult {
  const mime = (mimeType || '').toLowerCase();
  let result: IntegrityResult = { ok: true, truncated: false, warnings: [] };

  if (bytes.length === 0) {
    result = {
      ok: false,
      truncated: true,
      warnings: ['File contains 0 bytes.'],
    };
  } else if (matchBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) || mime === 'image/png') {
    if (matchBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      result = checkPngIntegrity(bytes);
    } else if (mime === 'image/png') {
      result = {
        ok: false,
        truncated: true,
        formatLabel: 'PNG image',
        warnings: ['Invalid PNG header — decoded bytes do not start with the PNG signature.'],
      };
    }
  } else if (matchBytes(bytes, [0xff, 0xd8, 0xff]) || mime === 'image/jpeg') {
    if (matchBytes(bytes, [0xff, 0xd8, 0xff])) {
      result = checkJpegIntegrity(bytes);
    } else if (mime === 'image/jpeg') {
      result = {
        ok: false,
        truncated: true,
        formatLabel: 'JPEG image',
        warnings: ['Invalid JPEG header — decoded bytes do not start with FF D8 FF.'],
      };
    }
  } else if (matchBytes(bytes, [0x47, 0x49, 0x46, 0x38])) {
    result = checkGifIntegrity(bytes);
  } else if (matchBytes(bytes, [0x52, 0x49, 0x46, 0x46]) && matchBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
    result = checkWebpIntegrity(bytes);
  } else if (matchBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    result = checkPdfIntegrity(bytes);
  } else if (matchBytes(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    result = checkZipIntegrity(bytes);
  } else if (bytes.length >= 12 && matchBytes(bytes, [0x66, 0x74, 0x79, 0x70], 4)) {
    result = checkMp4Integrity(bytes);
  } else if (matchBytes(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    result = { ok: true, truncated: false, formatLabel: 'WebM / Matroska video', warnings: [] };
  }

  if (result.truncated && sourceTextLength && COMMON_CUTOFF_LENGTHS.has(sourceTextLength)) {
    result.cutoffHint = `The pasted text is exactly ${sourceTextLength.toLocaleString()} characters long — a common chat, AI output, or clipboard truncation limit. The rest of the data was cut off before reaching TextVault.`;
  }

  return result;
}

/** Check text markup integrity (HTML / SVG) for truncation or unclosed embedded data URLs. */
export function checkMarkupIntegrity(text: string, ext: string): IntegrityResult {
  const warnings: string[] = [];
  const lowerExt = ext.toLowerCase();
  const sampleHead = text.slice(0, 1024).toLowerCase();
  const sampleTail = text.slice(Math.max(0, text.length - 1024)).toLowerCase();

  if (lowerExt === 'html' || lowerExt === 'htm') {
    if ((sampleHead.includes('<!doctype html') || sampleHead.includes('<html')) && !sampleTail.includes('</html>')) {
      warnings.push('Incomplete HTML document: missing closing </html> tag.');
    }
    if (text.includes('data:image/') && !sampleTail.includes('</html>') && !sampleTail.includes('>')) {
      warnings.push('Embedded data:image/ URL appears cut off mid-attribute before the closing quote or tag.');
    }
  } else if (lowerExt === 'svg') {
    if (sampleHead.includes('<svg') && !sampleTail.includes('</svg>')) {
      warnings.push('Incomplete SVG image: missing closing </svg> tag.');
    }
  }

  const truncated = warnings.length > 0;
  const result: IntegrityResult = {
    ok: !truncated,
    truncated,
    formatLabel: lowerExt.toUpperCase(),
    warnings,
  };
  if (truncated && COMMON_CUTOFF_LENGTHS.has(text.length)) {
    result.cutoffHint = `The pasted text is exactly ${text.length.toLocaleString()} characters long — a common chat, AI output, or clipboard truncation limit. The rest of the file was cut off before reaching TextVault.`;
  }
  return result;
}
