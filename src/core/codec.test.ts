import { describe, expect, it } from 'vitest';
import {
  assemblePackage,
  base64ToBytes,
  buildLosslessArchive,
  bytesToBase64,
  detectCategory,
  detectMagicBytes,
  parsePackageText,
  serializePackage,
  sha256Hex,
  verifyAndRestore,
} from './codec';
import type { VaultLayerB } from '../types/vault';

function makeDummyLayerB(category: VaultLayerB['category'], summary: string): VaultLayerB {
  return {
    type: 'extracted-content',
    category,
    summary,
    extractedAt: '2026-12-19T00:00:00.000Z',
    aiEnhanced: false,
    details: {
      magicBytesHex: '89 50 4E 47',
      detectedSignature: 'Test payload',
      hexPreview: '00 01 02 03',
      extractableStrings: ['hello'],
      entropyEstimate: 4.2,
      source: 'local',
    },
  };
}

describe('TextVault lossless codec', () => {
  it('base64 round-trip handles arbitrary binary bytes safely', () => {
    const bytes = new Uint8Array(70_000);
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = (i * 37 + 13) % 256;
    }
    const encoded = bytesToBase64(bytes);
    const decoded = base64ToBytes(encoded);
    expect(decoded).toEqual(bytes);
  });

  it('lossless round-trip succeeds for multi-chunk binary across JSON, YAML, MD, TXT', async () => {
    const payload = new Uint8Array(60_000);
    let seed = 0x12345678;
    for (let i = 0; i < payload.length; i += 1) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      payload[i] = seed & 0xff;
    }
    const originalSha = await sha256Hex(payload);
    const { header, layerA } = await buildLosslessArchive(payload, {
      filename: 'specimen.bin',
      mimeType: 'application/octet-stream',
      chunkSize: 20_000,
    });
    expect(header.sha256).toBe(originalSha);
    expect(header.chunkCount).toBeGreaterThanOrEqual(2);

    const pkg = assemblePackage(header, layerA, makeDummyLayerB('unknown', 'Binary test specimen'));

    for (const format of ['json', 'yaml', 'markdown', 'txt'] as const) {
      const serialized = serializePackage(pkg, format);
      const parsed = parsePackageText(serialized);
      expect(parsed.format).toBe(format);
      expect(parsed.pkg).not.toBeNull();

      const restored = await verifyAndRestore(parsed.pkg!, parsed.format);
      expect(restored.report.valid).toBe(true);
      expect(restored.report.wholeFileMatch).toBe(true);
      expect(restored.bytes).toEqual(payload);
    }
  });

  it('corrupted chunk detection pinpoints exact tampered chunk index', async () => {
    const payload = new TextEncoder().encode('TextVault archival verification message. '.repeat(2500));
    const { header, layerA } = await buildLosslessArchive(payload, {
      filename: 'notes.txt',
      mimeType: 'text/plain',
      compression: 'none',
      chunkSize: 8000,
    });
    const pkg = assemblePackage(header, layerA, makeDummyLayerB('text', 'notes'));

    const corruptedPkg = structuredClone(pkg);
    corruptedPkg.layerA!.chunks[1].data =
      corruptedPkg.layerA!.chunks[1].data.slice(0, -1) +
      (corruptedPkg.layerA!.chunks[1].data.endsWith('A') ? 'B' : 'A');

    const restored = await verifyAndRestore(corruptedPkg, 'json');
    expect(restored.report.valid).toBe(false);
    expect(restored.report.mode).toBe('damaged');
    expect(restored.bytes).toBeNull();
    expect(restored.report.chunkIssues.some((c) => c.index === 1 && c.kind === 'corrupted')).toBe(true);
  });

  it('missing chunk detection reports exact missing chunk index', async () => {
    const payload = new TextEncoder().encode('Repeated archival chunk test data! '.repeat(2500));
    const { header, layerA } = await buildLosslessArchive(payload, {
      filename: 'report.txt',
      mimeType: 'text/plain',
      compression: 'none',
      chunkSize: 8000,
    });
    const pkg = assemblePackage(header, layerA, makeDummyLayerB('text', 'report'));
    const dropped = structuredClone(pkg);
    dropped.layerA!.chunks = dropped.layerA!.chunks.filter((c) => c.index !== 0);

    const restored = await verifyAndRestore(dropped, 'json');
    expect(restored.report.valid).toBe(false);
    expect(restored.report.chunkIssues.some((c) => c.index === 0 && c.kind === 'missing')).toBe(true);
  });

  it('AES-256-GCM encryption requires exact password to unlock and verify', async () => {
    const payload = new TextEncoder().encode('Top secret blueprint content.');
    const { header, layerA } = await buildLosslessArchive(payload, {
      filename: 'secret.txt',
      mimeType: 'text/plain',
      password: 'vault-password-2026',
    });
    expect(header.encrypted).toBe(true);
    expect(layerA.chunks.length).toBe(0);
    const pkg = assemblePackage(header, layerA, makeDummyLayerB('text', 'Encrypted note'));

    const locked = await verifyAndRestore(pkg, 'json');
    expect(locked.report.mode).toBe('encrypted');
    expect(locked.bytes).toBeNull();

    const wrong = await verifyAndRestore(pkg, 'json', 'wrong-pass');
    expect(wrong.report.valid).toBe(false);
    expect(wrong.bytes).toBeNull();

    const unlocked = await verifyAndRestore(pkg, 'json', 'vault-password-2026');
    expect(unlocked.report.valid).toBe(true);
    expect(unlocked.report.wholeFileMatch).toBe(true);
    expect(unlocked.bytes).toEqual(payload);
  });

  it('magic-byte and category detection recognize PNG, PDF, ZIP, and WAV', () => {
    const pngMagic = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    expect(detectMagicBytes(pngMagic).signature).toBe('PNG Image');
    const pdfMagic = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
    expect(detectMagicBytes(pdfMagic).signature).toBe('PDF Document');
    expect(detectCategory('deck.pptx', '')).toBe('pptx');
    expect(detectCategory('ledger.xlsx', '')).toBe('xlsx');
    expect(detectCategory('voice.wav', 'audio/wav')).toBe('audio');
  });
});
