/**
 * Client-side MP4 / ISOBMFF moov-less bitstream analyzer, Annex-B extractor,
 * and reference-guided MP4 container rebuilder.
 *
 * Designed for unfinalized camera recordings where `mdat` is intact (often with
 * box size = 0 extending to EOF) but the trailing `moov` atom (containing VPS/SPS/PPS
 * and the frame index) was never written.
 */

export type RawStreamCodec = 'hevc' | 'h264' | 'unknown';

export interface RawNalInfo {
  /** Byte offset of the 4-byte length prefix in the original file buffer. */
  offset: number;
  /** Length of the NAL payload (excluding the 4-byte length prefix). */
  length: number;
  /** Codec-specific NAL unit type. */
  nalType: number;
  /** True for keyframe / random-access slices (HEVC IDR/CRA/BLA or H.264 IDR). */
  isKeyframe: boolean;
  /** True when the slice begins a new picture/frame. */
  firstSlice: boolean;
}

export interface RawMdatScan {
  codec: RawStreamCodec;
  mdatOffset: number;
  mdatPayloadOffset: number;
  mdatPayloadEnd: number;
  totalNals: number;
  estimatedFrames: number;
  keyframeCount: number;
  hasParameterSets: boolean;
  bytesScanned: number;
  percentValid: number;
  gopEstimate?: number;
  isLengthPrefixed: boolean;
  annexBStartCodes: number;
  sampleNals: Array<{ frame: number; offset: number; nalType: number }>;
}

export interface ReferenceMp4Config {
  codec: 'hevc' | 'h264';
  codecBoxType: 'hvcC' | 'avcC';
  sampleEntryType: 'hvc1' | 'hev1' | 'avc1' | 'avc3';
  codecConfigBoxBytes: Uint8Array;
  parameterSets: Uint8Array[];
  width: number;
  height: number;
  timescale: number;
  fpsEstimate?: number;
}

function readU32BE(b: Uint8Array, o: number): number {
  return ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
}

function readU64BE(b: Uint8Array, o: number): number {
  return readU32BE(b, o) * 0x100000000 + readU32BE(b, o + 4);
}

function readU16BE(b: Uint8Array, o: number): number {
  return ((b[o] << 8) | b[o + 1]) & 0xffff;
}

function writeU32BE(out: Uint8Array, o: number, v: number): void {
  out[o] = (v >>> 24) & 0xff;
  out[o + 1] = (v >>> 16) & 0xff;
  out[o + 2] = (v >>> 8) & 0xff;
  out[o + 3] = v & 0xff;
}

function writeU16BE(out: Uint8Array, o: number, v: number): void {
  out[o] = (v >>> 8) & 0xff;
  out[o + 1] = v & 0xff;
}

function readAscii(b: Uint8Array, o: number, len: number): string {
  let s = '';
  const end = Math.min(b.length, o + len);
  for (let i = o; i < end; i += 1) s += String.fromCharCode(b[i]);
  return s;
}

function ascii(s: string): Uint8Array {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i += 1) out[i] = s.charCodeAt(i) & 0xff;
  return out;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

function makeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  writeU32BE(out, 0, out.length);
  out.set(ascii(type), 4);
  out.set(payload, 8);
  return out;
}

function makeFullBox(type: string, version: number, flags: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + payload.length);
  writeU32BE(out, 0, out.length);
  out.set(ascii(type), 4);
  out[8] = version & 0xff;
  out[9] = (flags >>> 16) & 0xff;
  out[10] = (flags >>> 8) & 0xff;
  out[11] = flags & 0xff;
  out.set(payload, 12);
  return out;
}

/** Locate the first top-level `mdat` atom and its payload range (supports size=0 and 64-bit largesize). */
export function findMdatRange(bytes: Uint8Array): {
  mdatOffset: number;
  payloadOffset: number;
  payloadEnd: number;
  unfinalized: boolean;
} | null {
  let off = 0;
  let steps = 0;
  while (off + 8 <= bytes.length && steps < 128) {
    steps += 1;
    let size = readU32BE(bytes, off);
    const type = readAscii(bytes, off + 4, 4);
    let hdr = 8;
    let unfinalized = false;
    if (size === 1) {
      if (off + 16 > bytes.length) break;
      size = readU64BE(bytes, off + 8);
      hdr = 16;
    } else if (size === 0) {
      size = bytes.length - off;
      unfinalized = true;
    }
    if (size < hdr) break;
    if (type === 'mdat') {
      return {
        mdatOffset: off,
        payloadOffset: off + hdr,
        payloadEnd: Math.min(bytes.length, off + size),
        unfinalized,
      };
    }
    off += size;
  }
  return null;
}

function walkLengthPrefixed(
  bytes: Uint8Array,
  start: number,
  end: number,
  codec: 'hevc' | 'h264',
  collectSamples = false,
): {
  totalNals: number;
  frames: number;
  keyframes: number;
  hasParamSets: boolean;
  bytesScanned: number;
  gopEstimate?: number;
  samples: Array<{ frame: number; offset: number; nalType: number }>;
  nals: RawNalInfo[];
} {
  let pos = start;
  let totalNals = 0;
  let frames = 0;
  let keyframes = 0;
  let hasParamSets = false;
  const keyframeIndices: number[] = [];
  const samples: Array<{ frame: number; offset: number; nalType: number }> = [];
  const nals: RawNalInfo[] = [];

  while (pos + 6 <= end && totalNals < 250_000) {
    const len = readU32BE(bytes, pos);
    if (len < 2 || len > 16_000_000 || pos + 4 + len > end) break;
    const nalByte0 = bytes[pos + 4];
    if ((nalByte0 & 0x80) !== 0) break; // forbidden_zero_bit must be 0 in both H.264 and HEVC

    let nalType = 0;
    let isKeyframe = false;
    let firstSlice = false;

    if (codec === 'hevc') {
      const nuhLayerIdLow = bytes[pos + 5];
      if ((nuhLayerIdLow & 0x07) === 0) break; // nuh_temporal_id_plus1 must be >= 1
      nalType = (nalByte0 >> 1) & 0x3f;
      if (nalType === 32 || nalType === 33 || nalType === 34) hasParamSets = true;
      const isVcl = nalType <= 31;
      isKeyframe = nalType >= 16 && nalType <= 21; // BLA / IDR / CRA
      if (isVcl && len >= 3) {
        firstSlice = (bytes[pos + 6] & 0x80) !== 0; // first_slice_segment_in_pic_flag (H.265 §7.3.6.1)
      }
    } else {
      nalType = nalByte0 & 0x1f;
      if (nalType === 0 || nalType > 31) break;
      if (nalType === 7 || nalType === 8) hasParamSets = true;
      const isVcl = nalType >= 1 && nalType <= 5;
      isKeyframe = nalType === 5;
      if (isVcl && len >= 2) {
        // In H.264, first_mb_in_slice == 0 begins with MSB=1 (Exp-Golomb ue(0) = "1")
        firstSlice = (bytes[pos + 5] & 0x80) !== 0;
      }
    }

    if (firstSlice) {
      frames += 1;
      if (isKeyframe) {
        keyframes += 1;
        keyframeIndices.push(frames);
      }
      if (collectSamples && samples.length < 16) {
        samples.push({ frame: frames, offset: pos, nalType });
      }
    }
    if (collectSamples) {
      nals.push({ offset: pos, length: len, nalType, isKeyframe, firstSlice });
    }
    totalNals += 1;
    pos += 4 + len;
  }

  let gopEstimate: number | undefined;
  if (keyframeIndices.length >= 2) {
    gopEstimate = keyframeIndices[1] - keyframeIndices[0];
  }

  return {
    totalNals,
    frames,
    keyframes,
    hasParamSets,
    bytesScanned: pos - start,
    gopEstimate,
    samples,
    nals,
  };
}

/**
 * Scan the raw `mdat` payload of a moov-less MP4 file to detect length-prefixed
 * HEVC (hvcC) or H.264 (avcC) NAL streams and count intact frames/keyframes.
 */
export function scanRawMdatStream(bytes: Uint8Array): RawMdatScan | null {
  const mdat = findMdatRange(bytes);
  if (!mdat || mdat.payloadEnd - mdat.payloadOffset < 16) return null;

  const totalPayload = mdat.payloadEnd - mdat.payloadOffset;
  const hevc = walkLengthPrefixed(bytes, mdat.payloadOffset, mdat.payloadEnd, 'hevc', false);
  const h264 = walkLengthPrefixed(bytes, mdat.payloadOffset, mdat.payloadEnd, 'h264', false);

  // Also sample first 256 KB for Annex-B start codes
  let annexBStartCodes = 0;
  const annexLimit = Math.min(mdat.payloadEnd - 4, mdat.payloadOffset + 256_000);
  for (let i = mdat.payloadOffset; i < annexLimit; i += 1) {
    if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 0 && bytes[i + 3] === 1) {
      annexBStartCodes += 1;
    }
  }

  const hevcPct = (hevc.bytesScanned / totalPayload) * 100;
  const h264Pct = (h264.bytesScanned / totalPayload) * 100;

  let chosen: 'hevc' | 'h264' | 'unknown' = 'unknown';
  let stats = hevc;
  if (hevc.totalNals >= 4 && hevcPct >= 20 && hevc.bytesScanned >= h264.bytesScanned) {
    chosen = 'hevc';
    stats = hevc;
  } else if (h264.totalNals >= 4 && h264Pct >= 20) {
    chosen = 'h264';
    stats = h264;
  }

  if (chosen === 'unknown' && annexBStartCodes === 0) return null;

  return {
    codec: chosen,
    mdatOffset: mdat.mdatOffset,
    mdatPayloadOffset: mdat.payloadOffset,
    mdatPayloadEnd: mdat.payloadEnd,
    totalNals: stats.totalNals,
    estimatedFrames: stats.frames,
    keyframeCount: stats.keyframes,
    hasParameterSets: stats.hasParamSets,
    bytesScanned: stats.bytesScanned,
    percentValid: Math.round(((stats.bytesScanned / totalPayload) * 1000)) / 10,
    gopEstimate: stats.gopEstimate,
    isLengthPrefixed: chosen !== 'unknown',
    annexBStartCodes,
    sampleNals: stats.samples,
  };
}

/**
 * Parse a healthy reference MP4 from the same camera/app to extract its `hvcC` / `avcC`
 * decoder config box (VPS/SPS/PPS), dimensions, and frame rate estimate.
 */
export function extractReferenceMp4Config(refBytes: Uint8Array): ReferenceMp4Config | null {
  let width = 1280;
  let height = 720;
  let timescale = 90_000;
  let fpsEstimate: number | undefined;
  let codecBoxBytes: Uint8Array | null = null;
  let codecBoxType: 'hvcC' | 'avcC' | null = null;
  let sampleEntryType: 'hvc1' | 'hev1' | 'avc1' | 'avc3' | null = null;

  const parseBoxes = (start: number, end: number, depth: number) => {
    if (depth > 8) return;
    let pos = start;
    let steps = 0;
    while (pos + 8 <= end && steps < 256) {
      steps += 1;
      let size = readU32BE(refBytes, pos);
      const type = readAscii(refBytes, pos + 4, 4);
      let hdr = 8;
      if (size === 1 && pos + 16 <= end) {
        size = readU64BE(refBytes, pos + 8);
        hdr = 16;
      } else if (size === 0) {
        size = end - pos;
      }
      if (size < hdr || pos + size > end) break;
      const bodyStart = pos + hdr;
      const boxEnd = pos + size;

      if (type === 'moov' || type === 'trak' || type === 'mdia' || type === 'minf' || type === 'stbl') {
        parseBoxes(bodyStart, boxEnd, depth + 1);
      } else if (type === 'stsd' && bodyStart + 8 <= boxEnd) {
        parseBoxes(bodyStart + 8, boxEnd, depth + 1);
      } else if ((type === 'hvc1' || type === 'hev1' || type === 'avc1' || type === 'avc3') && bodyStart + 78 <= boxEnd) {
        if (!sampleEntryType) {
          sampleEntryType = type;
          const w = readU16BE(refBytes, bodyStart + 24);
          const h = readU16BE(refBytes, bodyStart + 26);
          if (w > 0 && h > 0) {
            width = w;
            height = h;
          }
          parseBoxes(bodyStart + 78, boxEnd, depth + 1);
        }
      } else if ((type === 'hvcC' || type === 'avcC') && !codecBoxBytes) {
        codecBoxType = type;
        codecBoxBytes = refBytes.slice(pos, boxEnd);
      } else if (type === 'mdhd' && bodyStart + 24 <= boxEnd && !fpsEstimate) {
        const version = refBytes[bodyStart];
        if (version === 0) {
          const ts = readU32BE(refBytes, bodyStart + 12);
          if (ts > 0) timescale = ts;
        }
      } else if (type === 'stts' && bodyStart + 16 <= boxEnd && !fpsEstimate) {
        const entryCount = readU32BE(refBytes, bodyStart + 4);
        if (entryCount >= 1) {
          const sampleDelta = readU32BE(refBytes, bodyStart + 12);
          if (sampleDelta > 0 && timescale > 0) {
            const fps = timescale / sampleDelta;
            if (fps >= 1 && fps <= 240) fpsEstimate = Math.round(fps * 100) / 100;
          }
        }
      }

      pos = boxEnd;
    }
  };

  parseBoxes(0, refBytes.length, 0);
  if (!codecBoxBytes || !codecBoxType || !sampleEntryType) return null;

  const foundBoxBytes: Uint8Array = codecBoxBytes;
  // Extract raw parameter-set NAL units for Annex-B export
  const paramSets: Uint8Array[] = [];
  const cfg = foundBoxBytes.subarray(8);
  if (codecBoxType === 'hvcC' && cfg.length >= 23) {
    const numArrays = cfg[22];
    let p = 23;
    for (let a = 0; a < numArrays && p + 3 <= cfg.length; a += 1) {
      const count = readU16BE(cfg, p + 1);
      p += 3;
      for (let i = 0; i < count && p + 2 <= cfg.length; i += 1) {
        const nalLen = readU16BE(cfg, p);
        p += 2;
        if (p + nalLen <= cfg.length) paramSets.push(cfg.slice(p, p + nalLen));
        p += nalLen;
      }
    }
  } else if (codecBoxType === 'avcC' && cfg.length >= 7) {
    let p = 5;
    const numSps = cfg[p] & 0x1f;
    p += 1;
    for (let i = 0; i < numSps && p + 2 <= cfg.length; i += 1) {
      const l = readU16BE(cfg, p);
      p += 2;
      if (p + l <= cfg.length) paramSets.push(cfg.slice(p, p + l));
      p += l;
    }
    if (p < cfg.length) {
      const numPps = cfg[p];
      p += 1;
      for (let i = 0; i < numPps && p + 2 <= cfg.length; i += 1) {
        const l = readU16BE(cfg, p);
        p += 2;
        if (p + l <= cfg.length) paramSets.push(cfg.slice(p, p + l));
        p += l;
      }
    }
  }

  return {
    codec: codecBoxType === 'hvcC' ? 'hevc' : 'h264',
    codecBoxType,
    sampleEntryType,
    codecConfigBoxBytes: codecBoxBytes,
    parameterSets: paramSets,
    width,
    height,
    timescale,
    fpsEstimate,
  };
}

/**
 * Extract a raw Annex-B elementary bitstream (`.h265` or `.h264`) from a moov-less MP4's `mdat`.
 * Optionally prepends VPS/SPS/PPS parameter sets extracted from a reference MP4.
 */
export function extractAnnexBFromMdat(
  brokenBytes: Uint8Array,
  options?: { codec?: 'hevc' | 'h264'; refBytes?: Uint8Array },
): { bytes: Uint8Array; codec: 'hevc' | 'h264'; extension: 'h265' | 'h264'; nalCount: number } | null {
  const mdat = findMdatRange(brokenBytes);
  if (!mdat) return null;
  const scan = scanRawMdatStream(brokenBytes);
  const codec: 'hevc' | 'h264' = options?.codec || (scan?.codec === 'h264' ? 'h264' : 'hevc');
  const walk = walkLengthPrefixed(brokenBytes, mdat.payloadOffset, mdat.payloadEnd, codec, true);
  if (walk.nals.length === 0) return null;

  const startCode = new Uint8Array([0, 0, 0, 1]);
  const chunks: Uint8Array[] = [];
  const refCfg = options?.refBytes ? extractReferenceMp4Config(options.refBytes) : null;
  if (refCfg && refCfg.codec === codec) {
    for (const ps of refCfg.parameterSets) {
      chunks.push(startCode, ps);
    }
  }
  for (const nal of walk.nals) {
    chunks.push(startCode, brokenBytes.subarray(nal.offset + 4, nal.offset + 4 + nal.length));
  }

  return {
    bytes: concatBytes(chunks),
    codec,
    extension: codec === 'hevc' ? 'h265' : 'h264',
    nalCount: walk.nals.length,
  };
}

/**
 * Rebuild a complete, fast-start playable MP4 file from a moov-less MP4 + a healthy
 * reference MP4 from the same camera/app (which provides the missing hvcC/avcC headers).
 */
export function rebuildMp4WithReference(
  brokenBytes: Uint8Array,
  refBytes: Uint8Array,
  fpsOverride?: number,
): { bytes: Uint8Array; codec: 'hevc' | 'h264'; frames: number; keyframes: number; durationSeconds: number } | { error: string } {
  const refCfg = extractReferenceMp4Config(refBytes);
  if (!refCfg) {
    return { error: 'The reference file does not contain a valid MP4 video decoder configuration (hvcC or avcC).' };
  }
  const mdat = findMdatRange(brokenBytes);
  if (!mdat) {
    return { error: 'Could not locate an mdat media payload atom in the broken video file.' };
  }

  const walk = walkLengthPrefixed(brokenBytes, mdat.payloadOffset, mdat.payloadEnd, refCfg.codec, true);
  if (walk.nals.length === 0 || walk.frames === 0) {
    return {
      error: `Found no valid ${refCfg.codec.toUpperCase()} frame slices matching the reference clip. Try a reference video recorded with the exact same camera app and resolution.`,
    };
  }

  // Group NAL units into video sample access units using firstSlice markers
  const samples: Array<{ bytes: Uint8Array; isKeyframe: boolean }> = [];
  let curParts: Uint8Array[] = [];
  let curKeyframe = false;
  for (const nal of walk.nals) {
    if (nal.firstSlice && curParts.length > 0) {
      samples.push({ bytes: concatBytes(curParts), isKeyframe: curKeyframe });
      curParts = [];
      curKeyframe = false;
    }
    const rawWithLen = brokenBytes.subarray(nal.offset, nal.offset + 4 + nal.length);
    curParts.push(rawWithLen);
    if (nal.isKeyframe) curKeyframe = true;
  }
  if (curParts.length > 0) {
    samples.push({ bytes: concatBytes(curParts), isKeyframe: curKeyframe });
  }

  const fps = fpsOverride && fpsOverride > 0 ? fpsOverride : refCfg.fpsEstimate || 30;
  const timescale = 90_000;
  const sampleDelta = Math.max(1, Math.round(timescale / fps));
  const durationTicks = samples.length * sampleDelta;
  const durationSeconds = Math.round((samples.length / fps) * 100) / 100;

  // Concatenate rebuilt mdat payload and record each sample's size + sync index
  const mdatPayload = concatBytes(samples.map((s) => s.bytes));
  const mdatBox = makeBox('mdat', mdatPayload);

  // Build stsd -> visual sample entry (hvc1/avc1) containing reference hvcC/avcC
  const visualEntryPayload = new Uint8Array(78 + refCfg.codecConfigBoxBytes.length);
  // 6 reserved bytes + data_reference_index = 1
  writeU16BE(visualEntryPayload, 6, 1);
  // width & height at offset 24 & 26
  writeU16BE(visualEntryPayload, 24, refCfg.width);
  writeU16BE(visualEntryPayload, 26, refCfg.height);
  // horiz/vert resolution 72 dpi (0x00480000)
  writeU32BE(visualEntryPayload, 28, 0x00480000);
  writeU32BE(visualEntryPayload, 32, 0x00480000);
  // frame_count = 1
  writeU16BE(visualEntryPayload, 40, 1);
  // depth = 0x0018
  writeU16BE(visualEntryPayload, 74, 0x0018);
  // pre_defined = -1
  writeU16BE(visualEntryPayload, 76, 0xffff);
  visualEntryPayload.set(refCfg.codecConfigBoxBytes, 78);

  const visualSampleEntry = makeBox(refCfg.sampleEntryType, visualEntryPayload);
  const stsdPayload = new Uint8Array(4 + visualSampleEntry.length);
  writeU32BE(stsdPayload, 0, 1);
  stsdPayload.set(visualSampleEntry, 4);
  const stsd = makeFullBox('stsd', 0, 0, stsdPayload);

  // stts: single constant-duration entry
  const sttsPayload = new Uint8Array(12);
  writeU32BE(sttsPayload, 0, 1);
  writeU32BE(sttsPayload, 4, samples.length);
  writeU32BE(sttsPayload, 8, sampleDelta);
  const stts = makeFullBox('stts', 0, 0, sttsPayload);

  // stss: sync sample (keyframe) table (1-based)
  const syncIndices: number[] = [];
  samples.forEach((s, idx) => {
    if (s.isKeyframe) syncIndices.push(idx + 1);
  });
  const stssPayload = new Uint8Array(4 + syncIndices.length * 4);
  writeU32BE(stssPayload, 0, syncIndices.length);
  syncIndices.forEach((sampleNum, i) => writeU32BE(stssPayload, 4 + i * 4, sampleNum));
  const stss = syncIndices.length > 0 ? makeFullBox('stss', 0, 0, stssPayload) : null;

  // stsc: 1 sample per chunk for simplicity & reliability
  const stscPayload = new Uint8Array(16);
  writeU32BE(stscPayload, 0, 1);
  writeU32BE(stscPayload, 4, 1);
  writeU32BE(stscPayload, 8, 1);
  writeU32BE(stscPayload, 12, 1);
  const stsc = makeFullBox('stsc', 0, 0, stscPayload);

  // stsz: individual sample sizes
  const stszPayload = new Uint8Array(8 + samples.length * 4);
  writeU32BE(stszPayload, 0, 0);
  writeU32BE(stszPayload, 4, samples.length);
  samples.forEach((s, i) => writeU32BE(stszPayload, 8 + i * 4, s.bytes.length));
  const stsz = makeFullBox('stsz', 0, 0, stszPayload);

  // Build ftyp first so we know exact chunk offset for fast-start moov before mdat
  const ftyp = makeBox('ftyp', concatBytes([ascii('isom'), new Uint8Array([0, 0, 2, 0]), ascii('isomiso2mp41')]));

  const buildMoov = (chunkBaseOffset: number): Uint8Array => {
    const stcoPayload = new Uint8Array(4 + samples.length * 4);
    writeU32BE(stcoPayload, 0, samples.length);
    let rel = 0;
    samples.forEach((s, i) => {
      writeU32BE(stcoPayload, 4 + i * 4, chunkBaseOffset + rel);
      rel += s.bytes.length;
    });
    const stco = makeFullBox('stco', 0, 0, stcoPayload);

    const stblChildren = stss ? [stsd, stts, stss, stsc, stsz, stco] : [stsd, stts, stsc, stsz, stco];
    const stbl = makeBox('stbl', concatBytes(stblChildren));

    const urlBox = makeFullBox('url ', 0, 1, new Uint8Array(0));
    const drefPayload = new Uint8Array(4 + urlBox.length);
    writeU32BE(drefPayload, 0, 1);
    drefPayload.set(urlBox, 4);
    const dref = makeFullBox('dref', 0, 0, drefPayload);
    const dinf = makeBox('dinf', dref);
    const vmhd = makeFullBox('vmhd', 0, 1, new Uint8Array(8));
    const minf = makeBox('minf', concatBytes([vmhd, dinf, stbl]));

    // mdhd (v0)
    const mdhdPayload = new Uint8Array(20);
    writeU32BE(mdhdPayload, 8, timescale);
    writeU32BE(mdhdPayload, 12, durationTicks);
    writeU16BE(mdhdPayload, 16, 0x55c4); // 'und'
    const mdhd = makeFullBox('mdhd', 0, 0, mdhdPayload);

    // hdlr (vide)
    const hdlrPayload = concatBytes([
      new Uint8Array(4),
      ascii('vide'),
      new Uint8Array(12),
      ascii('VideoHandler\0'),
    ]);
    const hdlr = makeFullBox('hdlr', 0, 0, hdlrPayload);
    const mdia = makeBox('mdia', concatBytes([mdhd, hdlr, minf]));

    // tkhd (v0, flags=3: enabled | in_movie)
    const tkhdPayload = new Uint8Array(80);
    writeU32BE(tkhdPayload, 8, 1); // track_ID = 1
    writeU32BE(tkhdPayload, 16, durationTicks);
    // identity matrix at offset 36
    writeU32BE(tkhdPayload, 36, 0x00010000);
    writeU32BE(tkhdPayload, 52, 0x00010000);
    writeU32BE(tkhdPayload, 68, 0x40000000);
    // width & height fixed 16.16 at offsets 72 & 76
    writeU32BE(tkhdPayload, 72, refCfg.width << 16);
    writeU32BE(tkhdPayload, 76, refCfg.height << 16);
    const tkhd = makeFullBox('tkhd', 0, 3, tkhdPayload);

    const trak = makeBox('trak', concatBytes([tkhd, mdia]));

    // mvhd (v0)
    const mvhdPayload = new Uint8Array(96);
    writeU32BE(mvhdPayload, 8, timescale);
    writeU32BE(mvhdPayload, 12, durationTicks);
    writeU32BE(mvhdPayload, 16, 0x00010000); // rate 1.0
    writeU16BE(mvhdPayload, 20, 0x0100); // volume 1.0
    // identity matrix at offset 32
    writeU32BE(mvhdPayload, 32, 0x00010000);
    writeU32BE(mvhdPayload, 48, 0x00010000);
    writeU32BE(mvhdPayload, 64, 0x40000000);
    writeU32BE(mvhdPayload, 92, 2); // next_track_ID
    const mvhd = makeFullBox('mvhd', 0, 0, mvhdPayload);

    return makeBox('moov', concatBytes([mvhd, trak]));
  };

  // First pass computes moov size; second pass fills exact fast-start stco offsets
  const placeholderMoov = buildMoov(0);
  const mdatPayloadStart = ftyp.length + placeholderMoov.length + 8;
  const finalMoov = buildMoov(mdatPayloadStart);

  return {
    bytes: concatBytes([ftyp, finalMoov, mdatBox]),
    codec: refCfg.codec,
    frames: samples.length,
    keyframes: syncIndices.length,
    durationSeconds,
  };
}
