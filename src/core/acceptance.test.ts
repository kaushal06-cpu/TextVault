import { describe, expect, it } from 'vitest';
import {
  assemblePackage,
  buildLosslessArchive,
  serializePackageToBlob,
  sha256Hex,
  verifyAndRestore,
} from './codec';
import { contrastRatio, passesWcagAA } from './contrast';
import { extractEmbeddedHtmlAssets } from './htmlAssets';
import {
  checkBase64Integrity,
  checkJsonIntegrity,
  checkMarkupIntegrity,
  checkMp4Integrity,
  checkPayloadIntegrity,
  checkPdfIntegrity,
  checkPngIntegrity,
  checkZipIntegrity,
  crc32,
  repairTruncatedHtml,
} from './integrity';
import { loadSessionState, saveSessionState } from './session';
import {
  buildSizeEstimateNotice,
  parseTvParts,
  reassembleTvParts,
  splitIntoTvParts,
} from './tvParts';
import type { VaultLayerB } from '../types/vault';

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  const checksum = crc32(out, 4, 8 + data.length);
  view.setUint32(8 + data.length, checksum, false);
  return out;
}

function buildValidPng(width: number, height: number, idatSize: number): Uint8Array {
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdrData = new Uint8Array(13);
  const ihdrView = new DataView(ihdrData.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // RGBA
  const ihdr = makePngChunk('IHDR', ihdrData);

  const idatData = new Uint8Array(idatSize);
  for (let i = 0; i < idatData.length; i += 1) {
    idatData[i] = (i * 31 + 17) & 0xff;
  }
  const idat = makePngChunk('IDAT', idatData);
  const iend = makePngChunk('IEND', new Uint8Array(0));

  const total = new Uint8Array(sig.length + ihdr.length + idat.length + iend.length);
  let off = 0;
  total.set(sig, off);
  off += sig.length;
  total.set(ihdr, off);
  off += ihdr.length;
  total.set(idat, off);
  off += idat.length;
  total.set(iend, off);
  return total;
}

function makeDummyLayerB(category: VaultLayerB['category'], summary: string): VaultLayerB {
  return {
    type: 'extracted-content',
    category,
    summary,
    extractedAt: '2026-12-19T00:00:00.000Z',
    aiEnhanced: false,
    details: {
      magicBytesHex: '',
      detectedSignature: 'Test',
      hexPreview: '',
      extractableStrings: [],
      entropyEstimate: 0,
      source: 'local',
    },
  };
}

describe('Acceptance: Integrity engine', () => {
  it('1. Cut-off PNG reports incomplete with percentage and honest guidance', () => {
    const fullPng = buildValidPng(512, 512, 120_000);
    const fullReport = checkPngIntegrity(fullPng);
    expect(fullReport.status).toBe('complete');

    const truncatedPng = fullPng.subarray(0, 12_000);
    const report = checkPngIntegrity(truncatedPng);
    expect(report.status).toBe('incomplete');
    expect(report.summary).toMatch(/Incomplete:/i);
    expect(report.summary).toMatch(/%/);
    expect(typeof report.percentComplete).toBe('number');
    expect(report.percentComplete!).toBeGreaterThan(0);
    expect(report.percentComplete!).toBeLessThan(100);
    expect(report.howToFix.length).toBeGreaterThan(0);
  });

  it('2. Corrupt PNG CRC is flagged as corrupt', () => {
    const png = buildValidPng(32, 32, 256);
    png[png.length - 1] ^= 0xff; // flip IEND CRC byte
    expect(checkPngIntegrity(png).status).toBe('corrupt');
  });

  it('3. MP4 box walker verifies complete box stream and flags truncation', () => {
    const makeBox = (type: string, payloadLen: number): Uint8Array => {
      const box = new Uint8Array(8 + payloadLen);
      new DataView(box.buffer).setUint32(0, box.length, false);
      for (let i = 0; i < 4; i += 1) box[4 + i] = type.charCodeAt(i);
      return box;
    };
    const ftyp = makeBox('ftyp', 12);
    const moov = makeBox('moov', 32);
    const mdat = makeBox('mdat', 200);
    const full = new Uint8Array(ftyp.length + moov.length + mdat.length);
    full.set(ftyp, 0);
    full.set(moov, ftyp.length);
    full.set(mdat, ftyp.length + moov.length);

    expect(checkMp4Integrity(full).status).toBe('complete');
    expect(checkMp4Integrity(full.subarray(0, full.length - 40)).status).toBe('incomplete');
  });

  it('4. PDF, ZIP, JSON, Base64, and HTML/SVG checks catch truncation cleanly', () => {
    const pdfOk = new TextEncoder().encode('%PDF-1.7\n1 0 obj<<>>endobj\n%%EOF\n');
    const pdfCut = new TextEncoder().encode('%PDF-1.7\n1 0 obj<<>>endobj\n');
    expect(checkPdfIntegrity(pdfOk).status).toBe('complete');
    expect(checkPdfIntegrity(pdfCut).status).toBe('incomplete');

    const emptyZip = new Uint8Array([
      0x50, 0x4b, 0x05, 0x06, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    ]);
    expect(checkZipIntegrity(emptyZip).status).toBe('complete');
    expect(checkZipIntegrity(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4])).status).toBe('incomplete');

    expect(checkJsonIntegrity('{"ok":true}').status).toBe('complete');
    expect(checkJsonIntegrity('{"ok":true').status).toBe('incomplete');
    expect(checkBase64Integrity('QUJDRA==').status).toBe('complete');
    expect(checkBase64Integrity('QUJDR').status).toBe('incomplete');
    expect(checkMarkupIntegrity('<html><body><div>ok</div></body></html>', false).status).toBe('complete');
    expect(checkMarkupIntegrity('<html><body><div class="box">cut', false).status).toBe('incomplete');
  });
});

describe('Acceptance: Complete 5 MB PNG round-trip', () => {
  it('round-trips a 5 MB PNG byte-identically via SHA-256 and compact Blob output', async () => {
    const png5Mb = buildValidPng(1024, 1024, 5 * 1024 * 1024);
    const originalSha = await sha256Hex(png5Mb);
    expect(checkPayloadIntegrity(png5Mb, 'image/png', 'large.png').status).toBe('complete');

    const { header, layerA } = await buildLosslessArchive(png5Mb, {
      filename: 'large.png',
      mimeType: 'image/png',
      compression: 'none',
      chunkSize: 512 * 1024,
    });
    expect(header.sha256).toBe(originalSha);

    const pkg = assemblePackage(header, layerA, makeDummyLayerB('image', '5 MB PNG'));
    const blob = serializePackageToBlob(pkg, 'json');
    expect(blob.size).toBeGreaterThan(png5Mb.length);

    const restored = await verifyAndRestore(pkg, 'json');
    expect(restored.report.valid).toBe(true);
    expect(restored.report.wholeFileMatch).toBe(true);
    expect(restored.bytes?.length).toBe(png5Mb.length);
    expect(await sha256Hex(restored.bytes!)).toBe(originalSha);
  });
});

describe('Acceptance: HTML with embedded images & truncation repair', () => {
  it('extracts and validates embedded PNG data URLs independently', () => {
    const goodPng = buildValidPng(4, 4, 24);
    const badPng = goodPng.subarray(0, 20);
    const toB64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64');

    const html = `<!doctype html><html><head><title>Anim</title></head><body>
      <img alt="Good icon" src="data:image/png;base64,${toB64(goodPng)}" />
      <img alt="Broken icon" src="data:image/png;base64,${toB64(badPng)}" />
    </body></html>`;

    const assets = extractEmbeddedHtmlAssets(html);
    expect(assets.length).toBe(2);
    expect(assets[0].integrity.status).toBe('complete');
    expect(assets[1].integrity.status).toBe('incomplete');
  });

  it('repairs truncated HTML for display only', () => {
    const truncated = '<!doctype html><html><body><div class="stage"><p>Animating';
    const repaired = repairTruncatedHtml(truncated, false);
    expect(repaired.repaired).toBe(true);
    expect(repaired.closedTags).toContain('div');
    expect(repaired.html).toContain('</body>');
    expect(repaired.html).toContain('</html>');
  });
});

describe('Acceptance: Large video estimate & TV-PART splitting/reassembly', () => {
  it('warns clearly when estimated output exceeds 8 MB and reassembles TV-PART out of order', () => {
    const notice = buildSizeEstimateNotice(33 * 1024 * 1024, 'This video');
    expect(notice.exceedsCopyLimit).toBe(true);
    expect(notice.message).toContain('33.0 MB');
    expect(notice.message).toContain('under 8 MB');
    expect(notice.recommendedParts).toBeGreaterThanOrEqual(5);

    const payload = 'TEXTVAULT-CHUNK-'.repeat(400);
    const parts = splitIntoTvParts(payload, 'clip.mp4', 1500);
    expect(parts.length).toBeGreaterThanOrEqual(4);

    // Parse out of order
    const shuffled = [parts[2], parts[0], parts[3], parts[1]].flatMap((p) => parseTvParts(p.content));
    const reassembled = reassembleTvParts(shuffled);
    expect(reassembled.complete).toBe(true);
    expect(reassembled.text).toBe(payload);

    // Missing part reported cleanly
    const partial = reassembleTvParts(shuffled.filter((p) => p.index !== 2));
    expect(partial.complete).toBe(false);
    expect(partial.missingIndices).toContain(2);
  });
});

describe('Acceptance: Session autosave recovery & WCAG AA contrast', () => {
  it('saves and recovers session state across reload', () => {
    const store = new Map<string, string>();
    const prev = globalThis.localStorage;
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => store.set(k, v),
        removeItem: (k: string) => store.delete(k),
      },
    });
    try {
      saveSessionState({ activeNav: 'restore', activeFormat: 'txt', restoreDraft: 'hello draft' });
      const loaded = loadSessionState();
      expect(loaded?.activeNav).toBe('restore');
      expect(loaded?.activeFormat).toBe('txt');
      expect(loaded?.restoreDraft).toBe('hello draft');
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prev });
    }
  });

  it('meets WCAG AA (>= 4.5:1) contrast on dark, light, and logo palettes', () => {
    // Dark theme tokens
    expect(passesWcagAA('#ECECEE', '#0F0F10')).toBe(true);
    expect(passesWcagAA('#ECECEE', '#151517')).toBe(true);
    expect(passesWcagAA('#ECECEE', '#1C1C1F')).toBe(true);
    expect(passesWcagAA('#A0A0A8', '#0F0F10')).toBe(true);
    expect(passesWcagAA('#A0A0A8', '#151517')).toBe(true);
    expect(passesWcagAA('#A0A0A8', '#1C1C1F')).toBe(true);
    expect(passesWcagAA('#7FB2FF', '#151517')).toBe(true);
    expect(passesWcagAA('#60A5FA', '#151517')).toBe(true); // dark app icon mark

    // Light theme tokens
    expect(passesWcagAA('#151618', '#F6F6F7')).toBe(true);
    expect(passesWcagAA('#151618', '#FFFFFF')).toBe(true);
    expect(passesWcagAA('#52565E', '#FFFFFF')).toBe(true);
    expect(passesWcagAA('#52565E', '#EFEFEC')).toBe(true);
    expect(passesWcagAA('#1D4ED8', '#FFFFFF')).toBe(true);
    expect(passesWcagAA('#2563EB', '#FFFFFF')).toBe(true); // light logo mark & primary button text

    // White text on primary accent button
    expect(contrastRatio('#FFFFFF', '#2563EB')).toBeGreaterThanOrEqual(4.5);
  });
});
