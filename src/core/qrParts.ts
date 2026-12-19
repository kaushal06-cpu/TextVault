export const SINGLE_QR_MAX_CHARS = 1800;
export const MULTI_QR_PART_CHARS = 1400;
export const MAX_QR_PARTS = 200;

export interface QrPartSplitResult {
  parts: string[];
  partCount: number;
  tooLarge: boolean;
  totalChars: number;
}

/** Split arbitrary text into numbered multi-part QR strings formatted as `TV<index>/<total>:<payload>`. */
export function splitIntoQrParts(text: string, partSize = MULTI_QR_PART_CHARS): QrPartSplitResult {
  const totalChars = text.length;
  if (totalChars === 0) {
    return { parts: [], partCount: 0, tooLarge: false, totalChars: 0 };
  }
  const safeSize = Math.max(100, partSize);
  const partCount = Math.ceil(totalChars / safeSize);
  if (partCount > MAX_QR_PARTS) {
    return { parts: [], partCount, tooLarge: true, totalChars };
  }
  const parts: string[] = [];
  for (let i = 0; i < partCount; i += 1) {
    const chunk = text.slice(i * safeSize, (i + 1) * safeSize);
    parts.push(`TV${i + 1}/${partCount}:${chunk}`);
  }
  return { parts, partCount, tooLarge: false, totalChars };
}

export interface ParsedQrPart {
  index: number;
  total: number;
  payload: string;
}

const QR_PART_RE = /^TV(\d+)\/(\d+):([\s\S]*)$/;

/** Parse a single scanned QR part string (`TV1/12:...`). Returns null if unrecognized. */
export function parseQrPart(raw: string): ParsedQrPart | null {
  const trimmed = raw.trim();
  const match = QR_PART_RE.exec(trimmed);
  if (!match) return null;
  const index = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isInteger(index) || !Number.isInteger(total) || total < 1 || index < 1 || index > total) {
    return null;
  }
  return { index, total, payload: match[3] };
}

export interface QrReassemblyResult {
  complete: boolean;
  expectedTotal: number;
  receivedIndices: number[];
  missingIndices: number[];
  invalidEntries: string[];
  assembledText: string;
}

/** Reassemble one or more scanned/pasted `TVi/N:...` QR parts in order, reporting missing or invalid items. */
export function reassembleQrParts(rawParts: string[]): QrReassemblyResult {
  const byIndex = new Map<number, string>();
  const invalidEntries: string[] = [];
  let expectedTotal = 0;

  for (const raw of rawParts) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const parsed = parseQrPart(trimmed);
    if (!parsed) {
      invalidEntries.push(trimmed.slice(0, 60));
      continue;
    }
    if (expectedTotal === 0) {
      expectedTotal = parsed.total;
    } else if (parsed.total !== expectedTotal) {
      invalidEntries.push(`Part ${parsed.index}/${parsed.total} does not match expected total ${expectedTotal}`);
      continue;
    }
    if (!byIndex.has(parsed.index)) {
      byIndex.set(parsed.index, parsed.payload);
    }
  }

  if (expectedTotal === 0) {
    return {
      complete: false,
      expectedTotal: 0,
      receivedIndices: [],
      missingIndices: [],
      invalidEntries,
      assembledText: '',
    };
  }

  const receivedIndices: number[] = [];
  const missingIndices: number[] = [];
  const chunks: string[] = [];
  for (let i = 1; i <= expectedTotal; i += 1) {
    const val = byIndex.get(i);
    if (val === undefined) {
      missingIndices.push(i);
    } else {
      receivedIndices.push(i);
      chunks.push(val);
    }
  }

  return {
    complete: missingIndices.length === 0 && invalidEntries.length === 0,
    expectedTotal,
    receivedIndices,
    missingIndices,
    invalidEntries,
    assembledText: missingIndices.length === 0 ? chunks.join('') : '',
  };
}
