import test from 'node:test';
import assert from 'node:assert/strict';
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

test('base64 round-trip handles arbitrary binary bytes safely', () => {
  const bytes = new Uint8Array(70_000);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = (i * 37 + 13) % 256;
  }
  const encoded = bytesToBase64(bytes);
  const decoded = base64ToBytes(encoded);
  assert.deepEqual(decoded, bytes);
});

test('lossless round-trip succeeds for text and multi-chunk binary across JSON, YAML, MD, TXT', async () => {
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
  assert.equal(header.sha256, originalSha);
  assert.ok(header.chunkCount >= 2);

  const pkg = assemblePackage(header, layerA, makeDummyLayerB('unknown', 'Binary test specimen'));

  for (const format of ['json', 'yaml', 'markdown', 'txt'] as const) {
    const serialized = serializePackage(pkg, format);
    const parsed = parsePackageText(serialized);
    assert.equal(parsed.format, format, `format mismatch for ${format}`);
    assert.ok(parsed.pkg, `parse failed for ${format}: ${parsed.error}`);

    const restored = await verifyAndRestore(parsed.pkg!, parsed.format);
    assert.equal(restored.report.valid, true, `restore invalid for ${format}`);
    assert.equal(restored.report.wholeFileMatch, true, `sha mismatch for ${format}`);
    assert.ok(restored.bytes);
    assert.deepEqual(restored.bytes, payload, `bytes differ for ${format}`);
  }
});

test('corrupted chunk detection pinpoints exact tampered chunk index', async () => {
  const payload = new TextEncoder().encode('TextVault archival verification message. '.repeat(2500));
  const { header, layerA } = await buildLosslessArchive(payload, {
    filename: 'notes.txt',
    mimeType: 'text/plain',
    compression: 'none',
    chunkSize: 8000,
  });
  const pkg = assemblePackage(header, layerA, makeDummyLayerB('text', 'notes'));

  // Corrupt chunk #1
  const corruptedPkg = structuredClone(pkg);
  corruptedPkg.layerA!.chunks[1].data =
    corruptedPkg.layerA!.chunks[1].data.slice(0, -1) +
    (corruptedPkg.layerA!.chunks[1].data.endsWith('A') ? 'B' : 'A');

  const restored = await verifyAndRestore(corruptedPkg, 'json');
  assert.equal(restored.report.valid, false);
  assert.equal(restored.report.mode, 'damaged');
  assert.equal(restored.bytes, null);
  assert.ok(restored.report.chunkIssues.some((c) => c.index === 1 && c.kind === 'corrupted'));
});

test('missing chunk detection reports exact missing chunk index', async () => {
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
  assert.equal(restored.report.valid, false);
  assert.ok(restored.report.chunkIssues.some((c) => c.index === 0 && c.kind === 'missing'));
});

test('AES-256-GCM encryption requires exact password to unlock and verify', async () => {
  const payload = new TextEncoder().encode('Top secret blueprint content.');
  const { header, layerA } = await buildLosslessArchive(payload, {
    filename: 'secret.txt',
    mimeType: 'text/plain',
    password: 'vault-password-2026',
  });
  assert.equal(header.encrypted, true);
  assert.equal(layerA.chunks.length, 0);
  const pkg = assemblePackage(header, layerA, makeDummyLayerB('text', 'Encrypted note'));

  const locked = await verifyAndRestore(pkg, 'json');
  assert.equal(locked.report.mode, 'encrypted');
  assert.equal(locked.bytes, null);

  const wrong = await verifyAndRestore(pkg, 'json', 'wrong-pass');
  assert.equal(wrong.report.valid, false);
  assert.equal(wrong.bytes, null);

  const unlocked = await verifyAndRestore(pkg, 'json', 'vault-password-2026');
  assert.equal(unlocked.report.valid, true);
  assert.equal(unlocked.report.wholeFileMatch, true);
  assert.deepEqual(unlocked.bytes, payload);
});

test('magic-byte and category detection recognize PNG, PDF, ZIP, and WAV', () => {
  const pngMagic = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.equal(detectMagicBytes(pngMagic).signature, 'PNG Image');
  const pdfMagic = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);
  assert.equal(detectMagicBytes(pdfMagic).signature, 'PDF Document');
  assert.equal(detectCategory('deck.pptx', ''), 'pptx');
  assert.equal(detectCategory('ledger.xlsx', ''), 'xlsx');
  assert.equal(detectCategory('voice.wav', 'audio/wav'), 'audio');
});
