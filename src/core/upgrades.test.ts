import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { bytesToBase64 } from './bytes';
import { CODE_GENERATORS, runCodeGenerator } from './codeGenerators';
import { embedAssetIntoHtml, normalizeInlineDataUrls, scanHtmlAssets } from './htmlAssets';
import { detectImportCandidates } from './importer';
import { checkBinaryIntegrity } from './integrity';
import { inspectMediaBytes } from './mediaForensics';
import { formatExtensionLabel, getExtensionEntry, getFormatTypeLabel } from './mime';
import { extractAnnexBFromMdat, rebuildMp4WithReference, scanRawMdatStream } from './mp4Repair';
import { readUploadAsText } from './readUpload';
import { DEFAULT_SETTINGS } from './settings';

// Minimal valid 1x1 transparent PNG bytes
const TINY_PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x44, 0x41,
  0x54, 0x78, 0x9c, 0x63, 0x60, 0x60, 0x60, 0x60,
  0x00, 0x00, 0x00, 0x05, 0x00, 0x01, 0xa5, 0xf6,
  0x45, 0x40, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45,
  0x4e, 0x44, 0xae, 0x42, 0x60, 0x82,
]);

function u32be(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function asciiBytes(s: string): number[] {
  return Array.from(s, (ch) => ch.charCodeAt(0));
}

function box(type: string, payload: number[]): number[] {
  const size = 8 + payload.length;
  return [...u32be(size), ...asciiBytes(type), ...payload];
}

function buildMp4Bytes(opts: {
  brand?: string;
  includeMoov?: boolean;
  includeMdat?: boolean;
  truncateMdat?: boolean;
  videoCodec?: string;
  audioCodec?: string;
}): Uint8Array {
  const ftyp = box('ftyp', [...asciiBytes(opts.brand ?? 'isom'), ...u32be(0x200), ...asciiBytes('isommp41')]);
  const parts: number[] = [...ftyp];

  if (opts.includeMdat !== false) {
    const mdatPayload = [0, 1, 2, 3, 4, 5, 6, 7];
    if (opts.truncateMdat) {
      // Claim 10,000 bytes but only include 8 bytes
      parts.push(...u32be(10_000), ...asciiBytes('mdat'), ...mdatPayload);
    } else {
      parts.push(...box('mdat', mdatPayload));
    }
  }

  if (opts.includeMoov !== false) {
    // Minimal mvhd v0 (timescale=1000, duration=5000 => 5.0s)
    const mvhdPayload = new Array<number>(100).fill(0);
    mvhdPayload[12] = 0x00;
    mvhdPayload[13] = 0x00;
    mvhdPayload[14] = 0x03;
    mvhdPayload[15] = 0xe8; // 1000
    mvhdPayload[16] = 0x00;
    mvhdPayload[17] = 0x00;
    mvhdPayload[18] = 0x13;
    mvhdPayload[19] = 0x88; // 5000
    const mvhd = box('mvhd', mvhdPayload);

    // Put codec FourCC markers inside a synthetic trak box so scanner finds them cleanly
    const trakPayload = [
      ...asciiBytes(opts.videoCodec ?? 'avc1'),
      ...asciiBytes(opts.audioCodec ?? 'mp4a'),
      0, 0, 0, 0,
    ];
    const trak = box('trak', trakPayload);
    parts.push(...box('moov', [...mvhd, ...trak]));
  }

  return new Uint8Array(parts);
}

describe('HTML asset scanning and Varta logo restoration', () => {
  const vartaSnippet = `<div class="varta-logo">
<img src="/images/varta-logo.png"
alt="Varta - Stories, Rhymes and Moral Values" />
</div>
<style>
.varta-logo {
display: flex;
justify-content: center;
align-items: center;
width: 100%;
}
.varta-logo img {
width: 100%;
max-width: 550px;
height: auto;
object-fit: contain;
}
</style>`;

  it('detects missing relative logo path in Varta snippet and embeds it inline', () => {
    const scan = scanHtmlAssets(vartaSnippet);
    expect(scan.missingRelative).toHaveLength(1);
    expect(scan.missingRelative[0].rawUrl).toBe('/images/varta-logo.png');
    expect(scan.missingRelative[0].filename).toBe('varta-logo.png');

    const res = detectImportCandidates(vartaSnippet);
    expect(res.candidates.length).toBeGreaterThanOrEqual(1);
    const htmlCand = res.candidates.find((c) => c.extension === 'html');
    expect(htmlCand).toBeTruthy();
    expect(htmlCand?.htmlAssets?.missingRelative).toHaveLength(1);

    const embedded = embedAssetIntoHtml(vartaSnippet, '/images/varta-logo.png', TINY_PNG, 'image/png');
    expect(embedded).not.toContain('/images/varta-logo.png');
    expect(embedded).toContain('data:image/png;base64,');
    const rescan = scanHtmlAssets(embedded);
    expect(rescan.missingRelative).toHaveLength(0);
    expect(rescan.embeddedData).toHaveLength(1);
    expect(rescan.embeddedData[0].corrupt).toBe(false);
  });

  it('restores full HTML page with whitespace-wrapped Base64 PNG logo', () => {
    const b64 = bytesToBase64(TINY_PNG);
    const wrapped = b64.match(/.{1,24}/g)!.join('\n  ');
    const htmlPage = `<!doctype html>
<html>
  <body>
    <div class="varta-logo">
      <img src="data:image/png;base64,
  ${wrapped}" alt="Varta Logo" />
    </div>
  </body>
</html>`;

    const normalized = normalizeInlineDataUrls(htmlPage);
    expect(normalized).toContain(`data:image/png;base64,${b64}`);

    const res = detectImportCandidates(htmlPage);
    const imgCand = res.candidates.find((c) => c.extension === 'png');
    expect(imgCand).toBeTruthy();
    expect(imgCand?.bytes).toBeDefined();
    expect(imgCand!.bytes!.length).toBe(TINY_PNG.length);
    const integrity = checkBinaryIntegrity(imgCand!.bytes!, 'image/png');
    expect(integrity.truncated).toBe(false);
    expect(integrity.ok).toBe(true);

    const htmlCand = res.candidates.find((c) => c.extension === 'html');
    expect(htmlCand).toBeTruthy();
    expect(htmlCand?.htmlAssets?.embeddedData).toHaveLength(1);
  });
});

describe('Truncated TextVault package diagnostics', () => {
  it('explains truncated VID_*.tvault.json archives clearly', () => {
    const truncatedPkg = `{
  "format": "textvault-package",
  "version": 2,
  "filename": "VID_20250508_235211_278.mp4",
  "mimeType": "video/mp4",
  "sizeBytes": 12456789,
  "chunkCount": 24,
  "chunks": ["AAAAHGZ0eXBpc29tAAACAGlzb21tcDQx`;
    const res = detectImportCandidates(truncatedPkg);
    expect(res.candidates).toHaveLength(0);
    expect(res.errorMessage).toBeTruthy();
    expect(res.errorMessage).toContain('VID_20250508_235211_278.mp4');
    expect(res.errorMessage).toContain('12,456,789');
  });
});

describe('MP4 media forensics', () => {
  it('detects valid H.264/AAC MP4 with moov duration and no warning', () => {
    const mp4 = buildMp4Bytes({ videoCodec: 'avc1', audioCodec: 'mp4a' });
    const f = inspectMediaBytes(mp4, 'video/mp4');
    expect(f.container).toBe('mp4');
    expect(f.hasMoov).toBe(true);
    expect(f.hasMdat).toBe(true);
    expect(f.truncated).toBe(false);
    expect(f.videoCodec).toBe('avc1');
    expect(f.audioCodec).toBe('mp4a');
    expect(f.durationSeconds).toBe(5);
    expect(f.diagnosis).toBeUndefined();
  });

  it('diagnoses missing moov index atom', () => {
    const mp4 = buildMp4Bytes({ includeMoov: false });
    const f = inspectMediaBytes(mp4, 'video/mp4');
    expect(f.hasMoov).toBe(false);
    expect(f.diagnosis).toContain('moov');
  });

  it('diagnoses truncated mdat atom', () => {
    const mp4 = buildMp4Bytes({ truncateMdat: true, includeMoov: false });
    const f = inspectMediaBytes(mp4, 'video/mp4');
    expect(f.truncated).toBe(true);
    expect(f.expectedTotalBytes).toBeGreaterThan(mp4.length);
  });

  it('diagnoses HEVC / H.265 codec compatibility', () => {
    const mp4 = buildMp4Bytes({ videoCodec: 'hvc1', audioCodec: 'mp4a' });
    const f = inspectMediaBytes(mp4, 'video/mp4');
    expect(f.videoCodec).toBe('hvc1');
    expect(f.diagnosis).toContain('HEVC');
  });
});

describe('Multi-format code generators', () => {
  it('provides 30+ code formats across all 5 groups and generates valid output', () => {
    expect(CODE_GENERATORS.length).toBeGreaterThanOrEqual(30);
    const groups = new Set(CODE_GENERATORS.map((g) => g.group));
    expect(groups).toEqual(new Set(['web', 'language', 'data', 'shell', 'raw']));

    for (const spec of CODE_GENERATORS) {
      const out = runCodeGenerator(spec.id, {
        name: 'logo.png',
        mime: 'image/png',
        bytes: TINY_PNG,
      });
      expect(out.error).toBeUndefined();
      expect(out.code.length).toBeGreaterThan(10);
    }
  });

  it('enforces maxBytes cap on hex-heavy generators', () => {
    const big = new Uint8Array(300 * 1024);
    const out = runCodeGenerator('rust', {
      name: 'big.bin',
      mime: 'application/octet-stream',
      bytes: big,
    });
    expect(out.code).toBe('');
    expect(out.error).toContain('capped');
  });
});

describe('Extension format type labels, light mode default, and binary upload reader', () => {
  it('labels format types beside extensions accurately', () => {
    expect(getFormatTypeLabel('mp4')).toBe('video');
    expect(getFormatTypeLabel('mp3')).toBe('audio');
    expect(getFormatTypeLabel('png')).toBe('image');
    expect(getFormatTypeLabel('svg')).toBe('vector');
    expect(getFormatTypeLabel('pdf')).toBe('document');
    expect(getFormatTypeLabel('zip')).toBe('archive');
    expect(getFormatTypeLabel('video.webm')).toBe('video');
    const mp4Entry = getExtensionEntry('mp4')!;
    expect(formatExtensionLabel(mp4Entry)).toBe('.mp4 (video)');
  });

  it('defaults theme to light mode', () => {
    expect(DEFAULT_SETTINGS.theme).toBe('light');
  });

  it('readUploadAsText preserves binary files as data URLs and reads text as UTF-8', async () => {
    const binFile = new File([TINY_PNG], 'logo.png', { type: 'image/png' });
    const binOut = await readUploadAsText(binFile);
    expect(binOut.startsWith('data:image/png;base64,')).toBe(true);
    expect(binOut).toContain(bytesToBase64(TINY_PNG));

    const txtFile = new File(['hello textvault'], 'note.txt', { type: 'text/plain' });
    const txtOut = await readUploadAsText(txtFile);
    expect(txtOut).toBe('hello textvault');
  });
});

describe('Real attached fixtures (moov-less HEVC MP4 & Varta HTML)', () => {
  const fixtureDir = path.resolve(process.cwd(), 'public/assets/aistudio');

  it('recovers HEVC stream stats and extracts Annex-B from real moov-less VID_20250508_235211_278 MP4', () => {
    const mp4Path = path.join(fixtureDir, 'VID_20250508_235211_278_2ac94d4f.mp4');
    if (!fs.existsSync(mp4Path)) return;
    const bytes = new Uint8Array(fs.readFileSync(mp4Path));

    const f = inspectMediaBytes(bytes, 'video/mp4');
    expect(f.container).toBe('mp4');
    expect(f.hasMoov).toBe(false);
    expect(f.hasMdat).toBe(true);
    expect(f.unfinalizedMdat).toBe(true);
    expect(f.rawStream).toBeTruthy();
    expect(f.rawStream?.codec).toBe('hevc');
    expect(f.rawStream?.percentValid).toBe(100);
    expect(f.rawStream?.totalNals).toBe(1518);
    expect(f.rawStream?.estimatedFrames).toBe(759);
    expect(f.rawStream?.keyframeCount).toBe(7);
    expect(f.rawStream?.gopEstimate).toBe(120);

    const annexB = extractAnnexBFromMdat(bytes, { codec: 'hevc' });
    expect(annexB).toBeTruthy();
    expect(annexB?.extension).toBe('h265');
    expect(annexB?.nalCount).toBe(1518);
    expect(Array.from(annexB!.bytes.slice(0, 4))).toEqual([0, 0, 0, 1]);

    // Build a minimal synthetic reference MP4 containing an hvc1/hvcC box and verify fast-start rebuild
    const hvccPayload = new Array<number>(23).fill(0);
    hvccPayload[0] = 1; // configurationVersion
    hvccPayload[22] = 0; // numOfArrays
    const hvcc = box('hvcC', hvccPayload);
    const hvc1Payload = new Array<number>(78).fill(0);
    hvc1Payload[7] = 1; // data_ref_idx
    hvc1Payload[24] = 0x04; hvc1Payload[25] = 0x38; // width 1080
    hvc1Payload[26] = 0x07; hvc1Payload[27] = 0x80; // height 1920
    const hvc1 = box('hvc1', [...hvc1Payload, ...hvcc]);
    const stsd = box('stsd', [0, 0, 0, 0, ...u32be(1), ...hvc1]);
    const refMp4 = new Uint8Array(box('moov', box('trak', box('mdia', box('minf', box('stbl', stsd))))));

    const rebuilt = rebuildMp4WithReference(bytes, refMp4, 30);
    expect('error' in rebuilt).toBe(false);
    if (!('error' in rebuilt)) {
      expect(rebuilt.codec).toBe('hevc');
      expect(rebuilt.frames).toBe(759);
      expect(rebuilt.keyframes).toBe(7);
      const check = inspectMediaBytes(rebuilt.bytes, 'video/mp4');
      expect(check.hasMoov).toBe(true);
      expect(check.hasMdat).toBe(true);
      expect(check.fastStart).toBe(true);
      expect(check.truncated).toBe(false);
      expect(check.videoCodec).toBe('hvc1');
    }
    expect(scanRawMdatStream(bytes)?.bytesScanned).toBe(bytes.length - 44);
  });

  it('restores complete Varta PNG from full HTML upload and detects 128KB paste truncation', () => {
    const fullPath = path.join(fixtureDir, 'varta-original-logo-embedded__3__8df3cb24.html');
    const cutPath = path.join(fixtureDir, 'Paste_December_23__2026_-_2_26PM_439d393d');
    if (!fs.existsSync(fullPath) || !fs.existsSync(cutPath)) return;

    const fullHtml = fs.readFileSync(fullPath, 'utf8');
    const cutHtml = fs.readFileSync(cutPath, 'utf8');
    expect(cutHtml.length).toBe(128_000);
    expect(fullHtml.startsWith(cutHtml)).toBe(true);

    const fullRes = detectImportCandidates(fullHtml);
    const pngCand = fullRes.candidates.find((c) => c.extension === 'png');
    expect(pngCand).toBeTruthy();
    expect(pngCand?.confidence).toBe('high');
    expect(pngCand?.sizeBytes).toBe(2_055_983);
    expect(pngCand?.integrity?.ok).toBe(true);
    expect(pngCand?.integrity?.truncated).toBe(false);

    const cutRes = detectImportCandidates(cutHtml);
    const cutPng = cutRes.candidates.find((c) => c.extension === 'png');
    expect(cutPng?.integrity?.truncated).toBe(true);
    expect(cutPng?.integrity?.cutoffHint).toContain('128,000');
  });

  it('prioritizes full HTML app (Tinker Lab) over embedded inline SVG logo', () => {
    const appPath = path.join(fixtureDir, 'Tinker_Lab__1__c73b318a.html');
    if (!fs.existsSync(appPath)) return;

    const appHtml = fs.readFileSync(appPath, 'utf8');
    const expectedBytes = Buffer.byteLength(appHtml, 'utf8');

    // Paste detection (no filename) derives filename from <title>
    const pastedRes = detectImportCandidates(appHtml);
    expect(pastedRes.status).toBe('detected');
    expect(pastedRes.candidates[0]?.extension).toBe('html');
    expect(pastedRes.candidates[0]?.mimeType).toBe('text/html');
    expect(pastedRes.candidates[0]?.confidence).toBe('high');
    expect(pastedRes.candidates[0]?.sizeBytes).toBe(expectedBytes);
    expect(pastedRes.candidates[0]?.integrity?.ok).toBe(true);
    expect(pastedRes.candidates[0]?.integrity?.truncated).toBe(false);
    expect(pastedRes.candidates[0]?.filename).toContain('tinker-lab');
    expect(pastedRes.candidates[0]?.filename.endsWith('.html')).toBe(true);

    // Upload detection preserves original filename
    const uploadRes = detectImportCandidates(appHtml, 'Tinker_Lab__1__c73b318a.html');
    expect(uploadRes.candidates[0]?.extension).toBe('html');
    expect(uploadRes.candidates[0]?.filename).toBe('Tinker_Lab__1__c73b318a.html');
    expect(uploadRes.candidates[0]?.sizeBytes).toBe(expectedBytes);

    // Inline SVG logo remains accessible only as a secondary option
    const svgCand = uploadRes.candidates.find((c) => c.extension === 'svg');
    expect(svgCand).toBeTruthy();
    expect(uploadRes.candidates.indexOf(svgCand!)).toBeGreaterThan(0);

    // Pure multi-SVG markup without an HTML document shell still prioritizes SVG
    const multiSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="8" height="8"/></svg>`;
    const svgOnlyRes = detectImportCandidates(multiSvg);
    expect(svgOnlyRes.candidates[0]?.extension).toBe('svg');
  });

  it('decodes raw Base64 payloads larger than the old 25M char cap', () => {
    // 26M+ chars of valid Base64 starting with PNG signature bytes
    const prefix = bytesToBase64(TINY_PNG.slice(0, 24)); // 32 chars
    const filler = 'AAAA'.repeat(6_500_000); // 26,000,000 chars
    const hugeB64 = prefix + filler;
    expect(hugeB64.length).toBeGreaterThan(25_000_000);

    const res = detectImportCandidates(hugeB64);
    expect(res.status).toBe('detected');
    expect(res.candidates[0]?.kind).toBe('raw-base64');
    expect(res.candidates[0]?.extension).toBe('png');
    expect(res.candidates[0]?.sizeBytes).toBeGreaterThan(19_000_000);
  });
});
