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
import { renderMatplotlibScript } from './matplotlibRenderer';
import { extractTopLevelSvgs, minifySvg, prepareSvgForRender, prettyPrintSvg, wrapImageInSvg } from './svgTools';
import { briefToJson, briefToMarkdown, briefToPdfBytes, briefToSrt, detectGenerationBrief } from './videoBrief';
import { buildCleanPythonScript, buildColabNotebook, detectVideoScript } from './videoScript';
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

  it('detects Python Stable Video Diffusion scripts, exports Colab .ipynb and clean .py, and routes to video-script preview', () => {
    const sampleScript = `# Install dependencies
!pip install -q diffusers transformers accelerate safetensors
!pip install -q imageio[ffmpeg]

import torch
from diffusers import StableVideoDiffusionPipeline
from diffusers.utils import load_image, export_to_video
from PIL import Image
import requests
from io import BytesIO

image_url = "https://images.unsplash.com/photo-1441974231531-c6227db76b6e?w=1024"
response = requests.get(image_url)
image = Image.open(BytesIO(response.content)).convert("RGB")
image = image.resize((1024, 576))

pipe = StableVideoDiffusionPipeline.from_pretrained(
    "stabilityai/stable-video-diffusion-img2vid-xt",
    torch_dtype=torch.float16,
    variant="fp16"
)
pipe.enable_model_cpu_offload()

frames = pipe(
    image,
    decode_chunk_size=4,
    num_frames=25,
    motion_bucket_id=180,
    noise_aug_strength=0.05
).frames[0]

export_to_video(frames, "viral_instagram_video.mp4", fps=7)
`;

    const info = detectVideoScript(sampleScript);
    expect(info).not.toBeNull();
    expect(info?.modelId).toBe('stabilityai/stable-video-diffusion-img2vid-xt');
    expect(info?.outputFilename).toBe('viral_instagram_video.mp4');
    expect(info?.resolution).toEqual({ width: 1024, height: 576 });
    expect(info?.numFrames).toBe(25);
    expect(info?.fps).toBe(7);
    expect(info?.durationSec).toBe(3.6);
    expect(info?.imageUrls[0]).toBe('https://images.unsplash.com/photo-1441974231531-c6227db76b6e?w=1024');
    expect(info?.pipCommands.length).toBe(2);
    expect(info?.hasGpuRequirement).toBe(true);

    const det = detectImportCandidates(sampleScript);
    expect(det.candidates[0]?.kind).toBe('video-script');
    expect(resolvePreviewKind('text/x-python', 'viral_instagram_video.py', 'text', undefined, det.candidates[0]?.videoScript)).toBe('video-script');

    const ipynb = JSON.parse(buildColabNotebook(info!));
    expect(ipynb.nbformat).toBe(4);
    expect(ipynb.metadata.accelerator).toBe('GPU');
    expect(ipynb.cells.length).toBe(4);
    expect(ipynb.cells[3].source.join('')).toContain('viral_instagram_video.mp4');

    const cleanPy = buildCleanPythonScript(sampleScript);
    expect(cleanPy).not.toMatch(/^!pip /m);
    expect(cleanPy).toContain('# Run in terminal first: pip install -q diffusers');
  });

  it('normalizes viewBox-only SVGs and separates multiple pasted SVGs cleanly', () => {
    const svgOne = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">
<defs>
  <linearGradient id="bg" x2="1" y2="1"><stop stop-color="#090c35"/><stop offset="1" stop-color="#061d42"/></linearGradient>
  <filter id="shadow"><feGaussianBlur stdDeviation="8"/></filter>
</defs>
<rect width="1024" height="1024" rx="100" fill="url(#bg)"/>
<text x="512" y="880" text-anchor="middle" filter="url(#shadow)">VARTA</text>
</svg>`;
    const svgTwo = `<?xml version="1.0" encoding="UTF-8"?>
<svg viewBox="0 0 1024 1024">
<circle cx="512" cy="512" r="460" fill="#2c8f52"/>
<text x="512" y="820" text-anchor="middle">STORIES • RHYMES</text>
</svg>`;

    // Single viewBox-only SVG normalization
    const prep1 = prepareSvgForRender(svgOne);
    expect(prep1.width).toBe(1024);
    expect(prep1.height).toBe(1024);
    expect(prep1.markup).toContain('width="1024"');
    expect(prep1.markup).toContain('height="1024"');
    expect(prep1.markup).toContain('xmlns="http://www.w3.org/2000/svg"');

    // Strips XML prolog and adds missing xmlns
    const prep2 = prepareSvgForRender(svgTwo);
    expect(prep2.markup.startsWith('<?xml')).toBe(false);
    expect(prep2.markup).toContain('xmlns="http://www.w3.org/2000/svg"');

    // Replaces percentage dimensions without creating duplicate width/height attrs
    const prepPct = prepareSvgForRender('<svg width="100%" height="100%" viewBox="0 0 800 600"><rect/></svg>');
    expect((prepPct.markup.match(/\bwidth=/g) || []).length).toBe(1);
    expect((prepPct.markup.match(/\bheight=/g) || []).length).toBe(1);
    expect(prepPct.markup).toContain('width="800"');

    // Adds viewBox when only explicit pixel width/height exist
    const prepNoVb = prepareSvgForRender('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect/></svg>');
    expect(prepNoVb.markup).toContain('viewBox="0 0 320 180"');

    // Single SVG detection
    const singleDet = detectImportCandidates(svgOne);
    expect(singleDet.candidates.length).toBe(1);
    expect(singleDet.candidates[0]?.confidence).toBe('high');
    expect(singleDet.candidates[0]?.extension).toBe('svg');
    expect(singleDet.candidates[0]?.integrity?.truncated).toBe(false);
    expect(singleDet.candidates[0]?.label).toContain('VARTA');
    expect(singleDet.candidates[0]?.label).toContain('1024×1024');
    expect(resolvePreviewKind('image/svg+xml', 'artwork.svg', 'image')).toBe('sandbox-svg');

    // Two SVGs pasted together -> 2 separate standalone candidates, NO concatenated broken SVG
    const multiDet = detectImportCandidates(`${svgOne}\n\n${svgTwo}`);
    expect(multiDet.candidates.length).toBe(2);
    expect(multiDet.candidates[0]?.filename).toBe('artwork-1.svg');
    expect(multiDet.candidates[1]?.filename).toBe('artwork-2.svg');
    for (const c of multiDet.candidates) {
      const txt = new TextDecoder().decode(c.bytes!);
      expect((txt.match(/<svg\b/gi) || []).length).toBe(1);
      expect((txt.match(/<\/svg>/gi) || []).length).toBe(1);
      expect(c.confidence).toBe('high');
    }

    // Nested <svg> stays a single top-level block
    const nested = `<svg viewBox="0 0 100 100"><svg x="10" y="10" width="20" height="20"><circle cx="10" cy="10" r="8"/></svg></svg>`;
    expect(extractTopLevelSvgs(nested).length).toBe(1);
  });

  it('renders Python matplotlib patch scripts directly into z-ordered SVG artwork', () => {
    const mplScript = `import matplotlib.pyplot as plt
import matplotlib.patches as patches
import numpy as np

fig, ax = plt.subplots(figsize=(12, 9), dpi=150)
ax.set_xlim(0, 1200)
ax.set_ylim(0, 900)
ax.set_aspect('equal')
ax.axis('off')

sky_extent = [0, 1200, 450, 900]
ax.imshow(np.array([[ [163/255, 218/255, 248/255], [198/255, 235/255, 253/255] ]]),
          extent=sky_extent, aspect='auto', interpolation='bicubic', zorder=1)

def draw_cloud(ax, cx, cy, blobs, zorder=2):
    for rx, ry, dx, dy in blobs:
        cloud = patches.Ellipse((cx + dx, cy + dy), rx * 2, ry * 2, color='white', zorder=zorder)
        ax.add_patch(cloud)

draw_cloud(ax, 150, 800, [(60, 45, 0, 0), (50, 40, -40, -10)])

ground = patches.Polygon([[0, 420], [1200, 420], [1200, 0], [0, 0]], color='#A1D45A', zorder=4)
ax.add_patch(ground)

hut_wall = patches.Rectangle((126, 350), 108, 50.4, color='#EAD6B8', ec='#8C6F4B', lw=2, zorder=6)
ax.add_patch(hut_wall)

bx, by = 600, 380
head = patches.Ellipse((bx, by + 160), 140, 130, color='#E5A675', ec='#7A4A28', lw=2.5, zorder=15)
ax.add_patch(head)

pleat_lines = [
    [[bx, by - 50], [bx - 10, by - 195]],
    [[bx - 10, by - 50], [bx - 30, by - 195]],
]
for p in pleat_lines:
    ax.plot([p[0][0], p[1][0]], [p[0][1], p[1][1]], color='#CC4400', lw=2.5, zorder=11)

laddoo = patches.Circle((bx - 142, by + 230), 24, color='#FFAE19', ec='#B26B00', lw=2.5, zorder=15)
ax.add_patch(laddoo)

plt.tight_layout()
plt.savefig("chota_bheem_animated.png", bbox_inches='tight', pad_inches=0)
plt.show()
`;

    const rendered = renderMatplotlibScript(mplScript);
    expect(rendered).not.toBeNull();
    expect(rendered?.width).toBe(1200);
    expect(rendered?.height).toBe(900);
    expect(rendered?.outputFilename).toBe('chota_bheem_animated.png');
    expect(rendered?.elementCount).toBeGreaterThanOrEqual(8);
    expect(rendered?.svg).toContain('linearGradient');
    expect(rendered?.svg).toContain('rgb(163,218,248)');
    expect(rendered?.svg).toContain('#A1D45A');
    expect(rendered?.svg).toContain('#FFAE19');
    expect(rendered?.svg).toContain('<polyline');
    // Head at data coords (bx=600, by+160=540) -> SVG coords (600, 900-540=360)
    expect(rendered?.svg).toContain('cx="600" cy="360"');

    // Verify z-order: gradient sky (z=1) appears before ground (z=4) which appears before head (z=15)
    const skyPos = rendered!.svg.indexOf('url(#mpl-grad-1)');
    const groundPos = rendered!.svg.indexOf('#A1D45A');
    const headPos = rendered!.svg.indexOf('#E5A675');
    expect(skyPos).toBeGreaterThan(0);
    expect(groundPos).toBeGreaterThan(skyPos);
    expect(headPos).toBeGreaterThan(groundPos);

    // Verify importer promotes rendered image above raw .py source
    const det = detectImportCandidates(mplScript);
    expect(det.candidates[0]?.extension).toBe('svg');
    expect(det.candidates[0]?.mimeType).toBe('image/svg+xml');
    expect(det.candidates[0]?.filename).toBe('chota_bheem_animated.svg');
    expect(det.candidates[0]?.confidence).toBe('high');
    expect(det.candidates[1]?.extension).toBe('py');
  });
});
