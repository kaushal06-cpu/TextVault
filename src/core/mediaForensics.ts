import { scanRawMdatStream, type RawMdatScan } from './mp4Repair';

export interface MediaAtomInfo {
  type: string;
  offset: number;
  size: number;
  truncated?: boolean;
}

export interface MediaForensics {
  container: 'mp4' | 'webm' | 'ogg' | 'avi' | 'mkv' | 'unknown';
  brand?: string;
  brandLabel?: string;
  videoCodec?: string;
  videoCodecLabel?: string;
  audioCodec?: string;
  audioCodecLabel?: string;
  durationSeconds?: number;
  resolution?: { width: number; height: number };
  hasMoov: boolean;
  hasMdat: boolean;
  unfinalizedMdat?: boolean;
  fastStart: boolean;
  truncated: boolean;
  expectedTotalBytes?: number;
  atoms: MediaAtomInfo[];
  warnings: string[];
  browserCanPlay?: 'probably' | 'maybe' | '';
  diagnosis?: string;
  rawStream?: RawMdatScan;
}

const BRAND_LABELS: Record<string, string> = {
  isom: 'MP4 Base Media (ISO/IEC 14496-12)',
  mp41: 'MP4 v1',
  mp42: 'MP4 v2 (ISO/IEC 14496-14)',
  avc1: 'MP4 (H.264 / AVC)',
  M4V: 'Apple M4V Video',
  M4A: 'Apple M4A Audio',
  'qt  ': 'Apple QuickTime (.mov)',
  dash: 'DASH Segmented MP4',
  f4v: 'Flash F4V',
  '3gp4': '3GPP Mobile Video',
  '3gp5': '3GPP Mobile Video',
  '3gp6': '3GPP Mobile Video',
  heic: 'HEIF Image Container',
};

const CODEC_LABELS: Record<string, string> = {
  avc1: 'H.264 / AVC (universally playable)',
  avc3: 'H.264 / AVC (universally playable)',
  hev1: 'HEVC / H.265 (often unsupported in desktop browsers)',
  hvc1: 'HEVC / H.265 (often unsupported in Chrome/Firefox)',
  vp08: 'VP8',
  vp09: 'VP9',
  av01: 'AV1',
  mp4v: 'MPEG-4 Part 2 (legacy; not playable in most browsers)',
  mp4a: 'AAC Audio',
  'ac-3': 'Dolby Digital AC-3 (limited browser support)',
  'ec-3': 'Dolby Digital Plus E-AC-3 (limited browser support)',
  Opus: 'Opus Audio',
  fLaC: 'FLAC Audio',
  samr: 'AMR Narrowband (mobile voice; unsupported in browsers)',
};

function readU32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readU64BE(bytes: Uint8Array, offset: number): number {
  const hi = readU32BE(bytes, offset);
  const lo = readU32BE(bytes, offset + 4);
  return hi * 0x100000000 + lo;
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = '';
  const end = Math.min(bytes.length, start + len);
  for (let i = start; i < end; i += 1) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function matchAt(bytes: Uint8Array, pattern: number[], offset = 0): boolean {
  if (bytes.length < offset + pattern.length) return false;
  for (let i = 0; i < pattern.length; i += 1) {
    if (bytes[offset + i] !== pattern[i]) return false;
  }
  return true;
}

function scanBytesForFourCC(bytes: Uint8Array, start: number, end: number, candidates: string[]): string | undefined {
  const limit = Math.min(end, bytes.length - 4);
  for (let i = start; i <= limit; i += 1) {
    const c0 = bytes[i];
    if (c0 < 32 || c0 > 122) continue;
    const tag = String.fromCharCode(bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]);
    if (candidates.includes(tag)) return tag;
  }
  return undefined;
}

function parseMvhdDuration(bytes: Uint8Array, mvhdStart: number, mvhdEnd: number): number | undefined {
  if (mvhdStart + 28 > mvhdEnd || mvhdEnd > bytes.length) return undefined;
  const version = bytes[mvhdStart + 8];
  if (version === 0 && mvhdStart + 28 <= mvhdEnd) {
    const timescale = readU32BE(bytes, mvhdStart + 20);
    const duration = readU32BE(bytes, mvhdStart + 24);
    if (timescale > 0 && duration > 0) return Math.round((duration / timescale) * 10) / 10;
  } else if (version === 1 && mvhdStart + 36 <= mvhdEnd) {
    const timescale = readU32BE(bytes, mvhdStart + 28);
    const duration = readU64BE(bytes, mvhdStart + 32);
    if (timescale > 0 && duration > 0) return Math.round((duration / timescale) * 10) / 10;
  }
  return undefined;
}

function parseTkhdResolution(bytes: Uint8Array, tkhdStart: number, tkhdEnd: number): { width: number; height: number } | undefined {
  if (tkhdEnd - tkhdStart < 84 || tkhdEnd > bytes.length) return undefined;
  const version = bytes[tkhdStart + 8];
  const widthOffset = tkhdStart + (version === 1 ? 88 : 76) + 8;
  if (widthOffset + 8 > tkhdEnd) return undefined;
  const wFixed = readU32BE(bytes, widthOffset);
  const hFixed = readU32BE(bytes, widthOffset + 4);
  const w = Math.round(wFixed / 65536);
  const h = Math.round(hFixed / 65536);
  if (w > 0 && h > 0 && w <= 16384 && h <= 16384) return { width: w, height: h };
  return undefined;
}

function inspectMoovMetadata(
  bytes: Uint8Array,
  moovStart: number,
  moovEnd: number,
): {
  videoCodec?: string;
  audioCodec?: string;
  durationSeconds?: number;
  resolution?: { width: number; height: number };
} {
  let durationSeconds: number | undefined;
  let resolution: { width: number; height: number } | undefined;
  const safeEnd = Math.min(moovEnd, bytes.length);

  // Walk immediate children of moov safely (limit iterations)
  let pos = moovStart + 8;
  let steps = 0;
  while (pos + 8 <= safeEnd && steps < 64) {
    steps += 1;
    let size = readU32BE(bytes, pos);
    const boxType = readAscii(bytes, pos + 4, 4);
    if (size === 1 && pos + 16 <= safeEnd) size = readU64BE(bytes, pos + 8);
    if (size === 0) size = safeEnd - pos;
    if (size < 8) break;
    const end = Math.min(safeEnd, pos + size);

    if (boxType === 'mvhd') {
      durationSeconds = parseMvhdDuration(bytes, pos, end);
    } else if (boxType === 'trak') {
      // Look for tkhd child to extract video frame dimensions
      let tpos = pos + 8;
      let tsteps = 0;
      while (tpos + 8 <= end && tsteps < 16) {
        tsteps += 1;
        let tsize = readU32BE(bytes, tpos);
        const ttype = readAscii(bytes, tpos + 4, 4);
        if (tsize === 1 && tpos + 16 <= end) tsize = readU64BE(bytes, tpos + 8);
        if (tsize === 0) tsize = end - tpos;
        if (tsize < 8) break;
        if (ttype === 'tkhd' && !resolution) {
          resolution = parseTkhdResolution(bytes, tpos, Math.min(end, tpos + tsize));
        }
        tpos += tsize;
      }
    }
    pos = end;
  }

  // Scan moov box for standard video & audio FourCC sample entry tags
  const videoCodec = scanBytesForFourCC(bytes, moovStart, safeEnd, ['avc1', 'avc3', 'hvc1', 'hev1', 'vp09', 'vp08', 'av01', 'mp4v']);
  const audioCodec = scanBytesForFourCC(bytes, moovStart, safeEnd, ['mp4a', 'Opus', 'fLaC', 'ac-3', 'ec-3', 'samr']);

  return { videoCodec, audioCodec, durationSeconds, resolution };
}

/** Inspect MP4/MOV/WebM/Ogg/AVI binary headers to diagnose playback issues clearly. */
export function inspectMediaBytes(bytes: Uint8Array, mimeType = ''): MediaForensics {
  const mime = mimeType.toLowerCase();
  const warnings: string[] = [];
  const atoms: MediaAtomInfo[] = [];

  if (bytes.length < 12) {
    return {
      container: 'unknown',
      hasMoov: false,
      hasMdat: false,
      fastStart: false,
      truncated: true,
      atoms,
      warnings: [`File is only ${bytes.length} bytes — too small to contain valid video headers.`],
      diagnosis: 'The file is empty or severely truncated. Re-export or re-upload the original recording.',
    };
  }

  // WebM / Matroska
  if (matchAt(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    const isWebm = mime.includes('webm') || readAscii(bytes, 0, Math.min(bytes.length, 64)).includes('webm');
    return {
      container: isWebm ? 'webm' : 'mkv',
      hasMoov: false,
      hasMdat: false,
      fastStart: true,
      truncated: false,
      atoms,
      warnings,
      diagnosis: isWebm
        ? undefined
        : 'Matroska (.mkv) containers often cannot play inline in browsers. Download and open in VLC or convert to MP4 (H.264/AAC).',
    };
  }

  // Ogg
  if (matchAt(bytes, [0x4f, 0x67, 0x67, 0x53])) {
    return { container: 'ogg', hasMoov: false, hasMdat: false, fastStart: true, truncated: false, atoms, warnings };
  }

  // AVI
  if (matchAt(bytes, [0x52, 0x49, 0x46, 0x46]) && matchAt(bytes, [0x41, 0x56, 0x49, 0x20], 8)) {
    return {
      container: 'avi',
      hasMoov: false,
      hasMdat: false,
      fastStart: false,
      truncated: false,
      atoms,
      warnings: ['AVI videos are generally not supported inline by modern web browsers.'],
      diagnosis: 'Download the restored .avi file and play it locally in VLC or Windows Media Player.',
    };
  }

  // ISOBMFF (MP4 / MOV / M4V / 3GP)
  if (!matchAt(bytes, [0x66, 0x74, 0x79, 0x70], 4)) {
    return {
      container: 'unknown',
      hasMoov: false,
      hasMdat: false,
      fastStart: false,
      truncated: false,
      atoms,
      warnings: ['File does not start with a recognized video container header (ftyp, WebM, Ogg, or AVI).'],
      diagnosis: 'The uploaded text/code does not decode to a valid binary video file. Check that you pasted a complete archive or uploaded the real video file.',
    };
  }

  const brand = readAscii(bytes, 8, 4);
  const brandLabel = BRAND_LABELS[brand.trim()] || BRAND_LABELS[brand] || brand.trim();

  let offset = 0;
  let hasMoov = false;
  let hasMdat = false;
  let unfinalizedMdat = false;
  let moovOffset = -1;
  let moovEnd = -1;
  let mdatOffset = -1;
  let truncated = false;
  let expectedTotalBytes: number | undefined;
  let steps = 0;

  while (offset + 8 <= bytes.length && steps < 256) {
    steps += 1;
    let size = readU32BE(bytes, offset);
    const boxType = readAscii(bytes, offset + 4, 4);

    if (size === 1) {
      if (offset + 16 > bytes.length) {
        truncated = true;
        atoms.push({ type: boxType, offset, size: 0, truncated: true });
        warnings.push(`Extended 64-bit size header for "${boxType}" atom is cut off at byte ${offset.toLocaleString()}.`);
        break;
      }
      size = readU64BE(bytes, offset + 8);
    } else if (size === 0) {
      if (boxType === 'mdat') unfinalizedMdat = true;
      size = bytes.length - offset;
    }

    if (size < 8) {
      truncated = true;
      atoms.push({ type: boxType, offset, size, truncated: true });
      warnings.push(`Corrupted box size (${size}) inside "${boxType}" at byte ${offset.toLocaleString()}.`);
      break;
    }

    const boxEnd = offset + size;
    const isCut = boxEnd > bytes.length;
    atoms.push({ type: boxType, offset, size, truncated: isCut });

    if (boxType === 'moov') {
      hasMoov = true;
      moovOffset = offset;
      moovEnd = Math.min(boxEnd, bytes.length);
    }
    if (boxType === 'mdat') {
      hasMdat = true;
      mdatOffset = offset;
    }

    if (isCut) {
      truncated = true;
      expectedTotalBytes = boxEnd;
      warnings.push(
        `Truncated "${boxType}" atom: header expects ${boxEnd.toLocaleString()} bytes, but only ${bytes.length.toLocaleString()} bytes are present.`,
      );
      break;
    }

    offset = boxEnd;
  }

  const fastStart = hasMoov && (mdatOffset < 0 || moovOffset < mdatOffset);
  let meta: ReturnType<typeof inspectMoovMetadata> = {};
  if (hasMoov && moovOffset >= 0 && moovEnd > moovOffset) {
    meta = inspectMoovMetadata(bytes, moovOffset, moovEnd);
  }

  let rawStream: RawMdatScan | undefined;
  if (!hasMoov && hasMdat) {
    rawStream = scanRawMdatStream(bytes) || undefined;
    if (rawStream && rawStream.isLengthPrefixed) {
      const codecName = rawStream.codec === 'hevc' ? 'HEVC (H.265)' : 'H.264 / AVC';
      warnings.push(
        `Recovered raw ${codecName} stream inside "mdat": ${rawStream.percentValid}% intact (${rawStream.totalNals.toLocaleString()} NAL units, ${rawStream.estimatedFrames.toLocaleString()} frames, ${rawStream.keyframeCount} keyframes${rawStream.gopEstimate ? `, GOP ${rawStream.gopEstimate}` : ''}).`,
      );
      if (!rawStream.hasParameterSets) {
        warnings.push(
          `VPS/SPS/PPS decoder headers are not inside "mdat" (they were stored in the missing "moov" atom). Supply a short healthy reference MP4 from the same camera below to rebuild a playable MP4.`,
        );
      }
      if (!meta.videoCodec) meta.videoCodec = rawStream.codec === 'hevc' ? 'hvc1' : 'avc1';
    }
  }

  if (!hasMoov) {
    warnings.push(
      unfinalizedMdat
        ? 'The "mdat" box has size = 0 (unfinalized recording) and no "moov" index atom at the end.'
        : 'Missing top-level "moov" playback index atom. Without "moov", browsers cannot decode the MP4 directly.',
    );
  } else if (!hasMdat && !truncated) {
    warnings.push('Missing "mdat" media payload atom — container has metadata only, no video frames.');
  }

  const videoCodecLabel = meta.videoCodec ? CODEC_LABELS[meta.videoCodec] || meta.videoCodec : undefined;
  const audioCodecLabel = meta.audioCodec ? CODEC_LABELS[meta.audioCodec] || meta.audioCodec : undefined;

  let browserCanPlay: MediaForensics['browserCanPlay'];
  if (typeof document !== 'undefined') {
    const v = document.createElement('video');
    if (meta.videoCodec) {
      const codecParam = meta.videoCodec === 'avc1' || meta.videoCodec === 'avc3'
        ? `${meta.videoCodec}.42E01E`
        : meta.videoCodec;
      const mimeProbe = meta.audioCodec === 'mp4a'
        ? `video/mp4; codecs="${codecParam}, mp4a.40.2"`
        : `video/mp4; codecs="${codecParam}"`;
      browserCanPlay = v.canPlayType(mimeProbe);
    } else {
      browserCanPlay = v.canPlayType(mimeType || 'video/mp4');
    }
  }

  let diagnosis: string | undefined;
  if (!hasMoov) {
    if (rawStream && rawStream.isLengthPrefixed) {
      const codecName = rawStream.codec === 'hevc' ? 'HEVC (H.265)' : 'H.264';
      diagnosis = `This MP4 has no "moov" index atom${unfinalizedMdat ? ' (unfinalized camera recording: mdat size = 0)' : ''}, BUT its video frames are ${rawStream.percentValid}% intact (${rawStream.estimatedFrames.toLocaleString()} ${codecName} frames, ${rawStream.keyframeCount} keyframes). Use the Recovery tools below with a short healthy MP4 from the same camera to rebuild a playable MP4 right in your browser, or export the raw .${rawStream.codec === 'hevc' ? 'h265' : 'h264'} bitstream.`;
    } else {
      diagnosis = 'This MP4 is missing its "moov" index atom (typically because the recording or file ended before the camera wrote "moov" at the end). Try repairing it with a healthy reference MP4 from the same camera using untrunc or upload a finalized recording.';
    }
  } else if (truncated) {
    diagnosis = `This MP4 ends early (got ${bytes.length.toLocaleString()} bytes${expectedTotalBytes ? ` of at least ${expectedTotalBytes.toLocaleString()}` : ''}). Re-upload the full archive file via Upload / ZIP instead of copying through clipboard.`;
  } else if (meta.videoCodec === 'hvc1' || meta.videoCodec === 'hev1') {
    diagnosis = 'This video uses HEVC (H.265), which many phone cameras record by default but Chrome/Firefox often cannot decode inline. Download the restored file to play in VLC/QuickTime, or convert it to H.264 (avc1) for browser playback.';
  } else if (meta.videoCodec === 'mp4v') {
    diagnosis = 'This video uses legacy MPEG-4 Part 2 (mp4v), which modern browsers no longer decode inline. Download it to play locally in VLC.';
  } else if (brand === 'qt  ') {
    diagnosis = 'This is an Apple QuickTime (.mov) container. Some browsers cannot decode QuickTime tracks inline — try downloading and opening locally.';
  } else if (meta.audioCodec === 'ac-3' || meta.audioCodec === 'ec-3') {
    diagnosis = 'Audio track uses Dolby AC-3 / E-AC-3, which most browsers do not decode inline. Download and play locally in VLC.';
  }

  return {
    container: 'mp4',
    brand,
    brandLabel,
    videoCodec: meta.videoCodec,
    videoCodecLabel,
    audioCodec: meta.audioCodec,
    audioCodecLabel,
    durationSeconds: meta.durationSeconds,
    resolution: meta.resolution,
    hasMoov,
    hasMdat,
    unfinalizedMdat,
    fastStart,
    truncated,
    expectedTotalBytes,
    atoms,
    warnings,
    browserCanPlay,
    diagnosis,
    rawStream,
  };
}
