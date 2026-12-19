import { describe, expect, it } from 'vitest';
import { resolvePreviewKind } from '../components/FilePreview';
import type { OutputFormat, VaultLayerB, VaultPackage } from '../types/vault';
import { decodeSharePayload, encodeSharePayload, isSafeHttpUrl } from './bytes';
import {
  assemblePackage,
  buildLosslessArchive,
  parsePackageText,
  serializePackage,
  sha256Hex,
  verifyAndRestore,
} from './codec';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getMessages } from './i18n';
import { buildDataUrl, detectImportCandidates } from './importer';
import { checkBinaryIntegrity, checkMarkupIntegrity } from './integrity';
import { reassembleQrParts, splitIntoQrParts } from './qrParts';
import { rebuildFromLayerB } from './rebuild';
import { minifySvg, prettyPrintSvg, wrapImageInSvg } from './svgTools';
import { briefToJson, briefToMarkdown, briefToPdfBytes, briefToSrt, detectGenerationBrief } from './videoBrief';
import { exportFilesAsZip, importTextFilesFromZip } from './zipBatch';

function makeLayerB(summary = 'Acceptance test fixture'): VaultLayerB {
  return {
    type: 'extracted-content',
    category: 'unknown',
    summary,
    extractedAt: new Date('2026-01-01T00:00:00.000Z').toISOString(),
    aiEnhanced: false,
    details: {
      magicBytesHex: '00010203',
      detectedSignature: 'Binary',
      hexPreview: '00 01 02 03',
      extractableStrings: [],
      entropyEstimate: 4.0,
      source: 'local',
    },
  };
}

describe('TextVault acceptance suite', () => {
  it('round-trips binary payloads byte-identically across all 4 formats and both compression modes', async () => {
    const sample = new Uint8Array(2048);
    for (let i = 0; i < sample.length; i += 1) {
      sample[i] = (i * 37 + 13) & 0xff;
    }
    const expectedSha = await sha256Hex(sample);
    const formats: OutputFormat[] = ['json', 'yaml', 'markdown', 'txt'];
    const compressions: Array<'gzip' | 'none'> = ['gzip', 'none'];

    for (const compression of compressions) {
      const archive = await buildLosslessArchive(sample, {
        filename: 'specimen.bin',
        mimeType: 'application/octet-stream',
        compression,
        chunkSize: 512,
      });
      const pkg = assemblePackage(archive.header, archive.layerA, makeLayerB());

      for (const fmt of formats) {
        const serialized = serializePackage(pkg, fmt);
        const detection = detectImportCandidates(serialized);
        expect(detection.candidates.length).toBeGreaterThan(0);
        const parsed = parsePackageText(serialized);
        expect(parsed.pkg).not.toBeNull();

        const restored = await verifyAndRestore(parsed.pkg!, fmt);
        expect(restored.report.valid).toBe(true);
        expect(restored.report.mode).toBe('exact');
        expect(restored.report.actualSha256).toBe(expectedSha);
        expect(restored.bytes).toEqual(sample);
      }
    }
  });

  it('encrypts with AES-256-GCM, rejects wrong password, and restores cleanly with correct password', async () => {
    const payload = new TextEncoder().encode('Confidential archival document contents — SHA verified.');
    const archive = await buildLosslessArchive(payload, {
      filename: 'secret.txt',
      mimeType: 'text/plain',
      compression: 'gzip',
      password: 'correct-horse-battery-staple',
    });
    const pkg = assemblePackage(archive.header, archive.layerA, makeLayerB('Encrypted payload'));

    const locked = await verifyAndRestore(pkg, 'json');
    expect(locked.report.mode).toBe('encrypted');
    expect(locked.bytes).toBeNull();

    const wrong = await verifyAndRestore(pkg, 'json', 'wrong-password');
    expect(wrong.report.valid).toBe(false);
    expect(wrong.bytes).toBeNull();

    const unlocked = await verifyAndRestore(pkg, 'json', 'correct-horse-battery-staple');
    expect(unlocked.report.valid).toBe(true);
    expect(unlocked.report.mode).toBe('exact');
    expect(unlocked.bytes).toEqual(payload);
  });

  it('detects corrupted and missing chunks accurately', async () => {
    const payload = new Uint8Array(4096);
    for (let i = 0; i < payload.length; i += 1) payload[i] = (i * 19 + 7) & 0xff;
    const archive = await buildLosslessArchive(payload, {
      filename: 'tampered.bin',
      mimeType: 'application/octet-stream',
      compression: 'none',
      chunkSize: 1024,
    });
    expect(archive.layerA.chunks.length).toBeGreaterThan(1);

    const corruptedLayerA = {
      ...archive.layerA,
      chunks: archive.layerA.chunks.map((c, idx) =>
        idx === 0 ? { ...c, data: `${c.data.slice(0, -4)}AAAA` } : c,
      ),
    };
    const corruptedPkg = assemblePackage(archive.header, corruptedLayerA, makeLayerB());
    const resCorrupt = await verifyAndRestore(corruptedPkg, 'json');
    expect(resCorrupt.report.valid).toBe(false);
    expect(resCorrupt.report.mode).toBe('damaged');
    expect(resCorrupt.report.chunkIssues.some((i) => i.kind === 'corrupted')).toBe(true);

    const missingLayerA = {
      ...archive.layerA,
      chunks: archive.layerA.chunks.slice(0, -1),
    };
    const missingPkg = assemblePackage(archive.header, missingLayerA, makeLayerB());
    const resMissing = await verifyAndRestore(missingPkg, 'json');
    expect(resMissing.report.valid).toBe(false);
    expect(resMissing.report.chunkIssues.some((i) => i.kind === 'missing')).toBe(true);
  });

  it('routes every supported preview kind correctly', () => {
    const brief = detectGenerationBrief({
      title: 'Solar Sail',
      scenes: [{ scene: 1, duration: '5s', visual: 'Gold sail opens in orbit', narration: 'Drift forward.' }],
    });
    expect(brief).not.toBeNull();
    expect(resolvePreviewKind('application/json', 'brief.json', 'text', brief!)).toBe('storyboard');
    expect(resolvePreviewKind('text/html', 'anim.html', 'text')).toBe('sandbox-html');
    expect(resolvePreviewKind('image/svg+xml', 'icon.svg', 'image')).toBe('sandbox-svg');
    expect(resolvePreviewKind('text/markdown', 'README.md', 'text')).toBe('markdown');
    expect(resolvePreviewKind('text/csv', 'data.csv', 'xlsx')).toBe('table');
    expect(resolvePreviewKind('application/json', 'config.json', 'text')).toBe('tree-json');
    expect(resolvePreviewKind('text/yaml', 'config.yaml', 'text')).toBe('tree-yaml');
    expect(resolvePreviewKind('application/xml', 'doc.xml', 'text')).toBe('tree-xml');
    expect(resolvePreviewKind('image/png', 'photo.png', 'image')).toBe('image');
    expect(resolvePreviewKind('audio/wav', 'clip.wav', 'audio')).toBe('audio');
    expect(resolvePreviewKind('video/mp4', 'movie.mp4', 'video')).toBe('video');
    expect(resolvePreviewKind('application/pdf', 'report.pdf', 'pdf')).toBe('pdf');
    expect(resolvePreviewKind('text/plain', 'notes.txt', 'text')).toBe('code');
    expect(resolvePreviewKind('application/octet-stream', 'dump.bin', 'unknown')).toBe('binary');
  });

  it('detects HTML animations, SVGs, PNG Data URLs, and blocks unsafe URLs', () => {
    const htmlDet = detectImportCandidates('<!doctype html><html><body><h1>Hi</h1></body></html>');
    expect(htmlDet.candidates[0]?.extension).toBe('html');

    const svgDet = detectImportCandidates(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>',
    );
    expect(svgDet.candidates[0]?.extension).toBe('svg');

    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const dataUrl = buildDataUrl(pngBytes, 'image/png');
    const dataDet = detectImportCandidates(dataUrl);
    expect(dataDet.candidates[0]?.mimeType).toBe('image/png');
    expect(dataDet.candidates[0]?.bytes).toEqual(pngBytes);

    expect(isSafeHttpUrl('https://example.com/file.pdf')).toBe(true);
    expect(isSafeHttpUrl('http://localhost:3000/api/health')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeHttpUrl('data:text/html,<script>alert(1)</script>')).toBe(false);
  });

  it('exports AI video generation briefs to Markdown, SRT, JSON, and valid PDF', async () => {
    const brief = detectGenerationBrief({
      title: 'Raindrop World',
      aspectRatio: '16:9',
      duration: '12s',
      scenes: [
        { scene: 1, duration: '4s', visual: 'Macro leaf tip', narration: 'A tiny lens.' },
        { scene: 2, duration: '4s', visual: 'Sunlit refraction', narration: 'Color explodes.' },
      ],
    });
    expect(brief).not.toBeNull();
    expect(briefToMarkdown(brief!)).toContain('Raindrop World');
    expect(briefToSrt(brief!)).toContain('A tiny lens.');
    expect(JSON.parse(briefToJson(brief!)).title).toBe('Raindrop World');

    const pdfBytes = await briefToPdfBytes(brief!);
    const pdfHeader = new TextDecoder().decode(pdfBytes.slice(0, 5));
    expect(pdfHeader).toBe('%PDF-');
  });

  it('splits & reassembles QR parts out-of-order and round-trips share payloads', () => {
    const bigText = 'TextVault-QR-Test-'.repeat(220);
    const split = splitIntoQrParts(bigText, 600);
    expect(split.parts.length).toBeGreaterThan(2);

    const reversed = [...split.parts].reverse();
    const reassembled = reassembleQrParts(reversed);
    expect(reassembled.complete).toBe(true);
    expect(reassembled.assembledText).toBe(bigText);

    const share = encodeSharePayload(bigText);
    expect(decodeSharePayload(share.encoded)).toBe(bigText);
  });

  it('minifies, pretty-prints, and wraps images in valid SVG markup', () => {
    const rawSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><!-- comment --><rect width="100" height="100"/></svg>';
    const mini = minifySvg(rawSvg);
    expect(mini).not.toContain('<!--');
    const pretty = prettyPrintSvg(mini);
    expect(pretty).toContain('\n');

    const wrapped = wrapImageInSvg(new Uint8Array([1, 2, 3, 4]), 'image/png', 100, 50);
    expect(wrapped).toContain('data:image/png;base64,');
    expect(wrapped).toContain('viewBox="0 0 100 50"');
  });

  it('rebuilds approximate documents from Layer B metadata without Layer A', async () => {
    const source = new TextEncoder().encode('Quarterly revenue grew 18% YoY.');
    const archive = await buildLosslessArchive(source, {
      filename: 'notes.txt',
      mimeType: 'text/plain',
      compression: 'none',
    });
    const pkg: VaultPackage = {
      header: archive.header,
      layerB: {
        type: 'extracted-content',
        category: 'text',
        summary: 'Quarterly summary',
        extractedAt: new Date().toISOString(),
        aiEnhanced: false,
        details: {
          text: 'Quarterly revenue grew 18% YoY.',
          headings: ['Overview'],
          source: 'local',
        },
      },
    };
    const md = await rebuildFromLayerB(pkg, 'markdown');
    expect(new TextDecoder().decode(md.bytes)).toContain('Quarterly revenue grew 18%');
    const pdf = await rebuildFromLayerB(pkg, 'pdf');
    expect(new TextDecoder().decode(pdf.bytes.slice(0, 5))).toBe('%PDF-');
  });

  it('round-trips ZIP batches preserving filenames and contents', async () => {
    const zipBytes = await exportFilesAsZip([
      { filename: 'alpha.json', bytes: new TextEncoder().encode('{"a":1}') },
      { filename: 'beta.txt', bytes: new TextEncoder().encode('hello zip') },
    ]);
    const extracted = await importTextFilesFromZip(zipBytes);
    expect(extracted.map((e) => e.name).sort()).toEqual(['alpha.json', 'beta.txt']);
    expect(extracted.find((e) => e.name === 'beta.txt')?.text).toBe('hello zip');
  });

  it('provides complete localized message bundles for en, hi, and gu', () => {
    for (const locale of ['en', 'hi', 'gu'] as const) {
      const m = getMessages(locale);
      expect(m.navEncode.length).toBeGreaterThan(0);
      expect(m.navRestore.length).toBeGreaterThan(0);
      expect(m.encodeTitle.length).toBeGreaterThan(0);
      expect(m.offlineBanner.length).toBeGreaterThan(0);
    }
  });

  it('detects truncated PNG images missing IEND and downgrades confidence to low', () => {
    // Valid PNG signature + IHDR (1254x1254) + truncated IDAT chunk without IEND
    const png = new Uint8Array(64);
    png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
    // IHDR length = 13
    png.set([0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52], 8);
    // width = 1254 (0x000004E6), height = 1254
    png.set([0x00, 0x00, 0x04, 0xe6, 0x00, 0x00, 0x04, 0xe6], 16);
    // IDAT claiming 50000 bytes
    png.set([0x00, 0x00, 0xc3, 0x50, 0x49, 0x44, 0x41, 0x54], 33);

    const check = checkBinaryIntegrity(png, 'image/png', 128_000);
    expect(check.ok).toBe(false);
    expect(check.truncated).toBe(true);
    expect(check.dimensions).toEqual({ width: 1254, height: 1254 });
    expect(check.warnings.join(' ')).toContain('IEND');
    expect(check.cutoffHint).toContain('128,000');

    const det = detectImportCandidates(buildDataUrl(png, 'image/png'));
    expect(det.candidates[0]?.confidence).toBe('low');
    expect(det.candidates[0]?.integrity?.truncated).toBe(true);

    // Complete tiny PNG (signature + IHDR + IEND) passes cleanly
    const complete = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
      0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
      0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde,
      0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
      0xae, 0x42, 0x60, 0x82,
    ]);
    const okCheck = checkBinaryIntegrity(complete, 'image/png');
    expect(okCheck.ok).toBe(true);
    expect(okCheck.truncated).toBe(false);
  });

  it('flags the real truncated 128k HTML/PNG attachment accurately when present', () => {
    const fixturePath = resolve(process.cwd(), 'public/assets/aistudio/Paste_December_19__2026_-_8_05PM_439d393d');
    if (!existsSync(fixturePath)) return;
    const raw = readFileSync(fixturePath, 'utf8');
    const det = detectImportCandidates(raw);
    const pngCand = det.candidates.find((c) => c.extension === 'png');
    expect(pngCand).toBeDefined();
    expect(pngCand?.confidence).toBe('low');
    expect(pngCand?.integrity?.truncated).toBe(true);
    expect(pngCand?.integrity?.dimensions).toEqual({ width: 1254, height: 1254 });
    expect(pngCand?.integrity?.cutoffHint).toContain('128,000');
  });

  it('detects truncated vs valid MP4 container atoms and incomplete HTML/SVG markup', () => {
    const validMp4 = new Uint8Array(48);
    // ftyp box (16 bytes)
    validMp4.set([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d], 0);
    // moov box (16 bytes)
    validMp4.set([0, 0, 0, 16, 0x6d, 0x6f, 0x6f, 0x76], 16);
    // mdat box (16 bytes)
    validMp4.set([0, 0, 0, 16, 0x6d, 0x64, 0x61, 0x74], 32);
    expect(checkBinaryIntegrity(validMp4, 'video/mp4').ok).toBe(true);

    // Truncated MP4 (mdat declares 5000 bytes, missing moov)
    const cutMp4 = new Uint8Array(32);
    cutMp4.set([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d], 0);
    cutMp4.set([0, 0, 0x13, 0x88, 0x6d, 0x64, 0x61, 0x74], 16);
    const mp4Check = checkBinaryIntegrity(cutMp4, 'video/mp4');
    expect(mp4Check.ok).toBe(false);
    expect(mp4Check.truncated).toBe(true);
    expect(mp4Check.warnings.join(' ')).toContain('moov');

    expect(checkMarkupIntegrity('<!doctype html><html><body><img src="data:image/png;base64,AAAA', 'html').truncated).toBe(true);
    expect(checkMarkupIntegrity('<svg xmlns="http://www.w3.org/2000/svg"><circle', 'svg').truncated).toBe(true);
    expect(checkMarkupIntegrity('<svg xmlns="http://www.w3.org/2000/svg"></svg>', 'svg').truncated).toBe(false);
  });

  it('round-trips a large 2.5 MB MP4-like payload using compact JSON without regex/memory blowup', async () => {
    const size = 2.5 * 1024 * 1024;
    const video = new Uint8Array(size);
    video.set([0, 0, 0, 16, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d], 0);
    video.set([0, 0, 0, 16, 0x6d, 0x6f, 0x6f, 0x76], 16);
    const mdatSize = size - 32;
    video[32] = (mdatSize >>> 24) & 0xff;
    video[33] = (mdatSize >>> 16) & 0xff;
    video[34] = (mdatSize >>> 8) & 0xff;
    video[35] = mdatSize & 0xff;
    video.set([0x6d, 0x64, 0x61, 0x74], 36);
    for (let i = 40; i < size; i += 97) video[i] = i & 0xff;

    const expectedSha = await sha256Hex(video);
    const archive = await buildLosslessArchive(video, {
      filename: 'sample-clip.mp4',
      mimeType: 'video/mp4',
      compression: 'none',
    });
    const pkg = assemblePackage(archive.header, archive.layerA, makeLayerB('MP4 video fixture'));

    // Compact JSON for >1 MB files (no pretty indentation newlines)
    const serialized = serializePackage(pkg, 'json');
    expect(serialized.includes('\n  "')).toBe(false);

    const det = detectImportCandidates(serialized);
    expect(det.candidates[0]?.kind).toBe('textvault-package');
    const restored = await verifyAndRestore(det.candidates[0]!.pkg!, 'json');
    expect(restored.report.valid).toBe(true);
    expect(restored.report.actualSha256).toBe(expectedSha);
    expect(restored.bytes?.length).toBe(size);
  });
});
