import { describe, expect, it } from 'vitest';
import {
  base64ToBytes,
  bytesToBase64,
  decodeSharePayload,
  encodeSharePayload,
  toArrayBuffer,
  utf8ToBase64Url,
  base64UrlToUtf8,
} from './bytes';
import { assemblePackage, buildLosslessArchive, parsePackageText, serializePackage, verifyAndRestore } from './codec';
import { candidateFromJsonField, detectImportCandidates } from './importer';
import { MAX_QR_PARTS, MULTI_QR_PART_CHARS, parseQrPart, reassembleQrParts, splitIntoQrParts } from './qrParts';
import { minifySvg, prettyPrintSvg, wrapImageInSvg } from './svgTools';
import type { VaultLayerB } from '../types/vault';

// Minimal valid magic-byte fixtures for 10 file types
const PNG_1X1 = base64ToBytes(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
);
const JPG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00]);
const SVG_SOURCE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#4F46E5"/></svg>`;
const MP4_BYTES = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00]);
const MP3_BYTES = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x21, 0x54, 0x49, 0x54, 0x32]);
const PDF_BYTES = new TextEncoder().encode('%PDF-1.7\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');
const ZIP_BYTES = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00]);
const TXT_BYTES = new TextEncoder().encode('Hello TextVault! Unicode check: café, 日本語, 🔒');

const PNG_B64 = bytesToBase64(PNG_1X1);
const MP3_B64 = bytesToBase64(MP3_BYTES);
const PDF_B64 = bytesToBase64(PDF_BYTES);

function makeLayerB(category: VaultLayerB['category']): VaultLayerB {
  return {
    type: 'extracted-content',
    category,
    summary: `Fixture for ${category}`,
    extractedAt: '2026-12-19T00:00:00.000Z',
    aiEnhanced: false,
    details: {
      magicBytesHex: '00 00',
      detectedSignature: 'Fixture',
      hexPreview: '00 00',
      extractableStrings: [],
      entropyEstimate: 3.1,
      source: 'local',
    },
  };
}

describe('Round-trip byte identity across file types', () => {
  const fixtures: Array<{ filename: string; mimeType: string; bytes: Uint8Array; category: VaultLayerB['category'] }> = [
    { filename: 'pixel.png', mimeType: 'image/png', bytes: PNG_1X1, category: 'image' },
    { filename: 'photo.jpg', mimeType: 'image/jpeg', bytes: JPG_BYTES, category: 'image' },
    { filename: 'icon.svg', mimeType: 'image/svg+xml', bytes: new TextEncoder().encode(SVG_SOURCE), category: 'image' },
    { filename: 'clip.mp4', mimeType: 'video/mp4', bytes: MP4_BYTES, category: 'video' },
    { filename: 'track.mp3', mimeType: 'audio/mpeg', bytes: MP3_BYTES, category: 'audio' },
    { filename: 'brief.pdf', mimeType: 'application/pdf', bytes: PDF_BYTES, category: 'pdf' },
    { filename: 'doc.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', bytes: ZIP_BYTES, category: 'docx' },
    { filename: 'sheet.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', bytes: ZIP_BYTES, category: 'xlsx' },
    { filename: 'archive.zip', mimeType: 'application/zip', bytes: ZIP_BYTES, category: 'archive' },
    { filename: 'notes.txt', mimeType: 'text/plain', bytes: TXT_BYTES, category: 'text' },
  ];

  for (const fx of fixtures) {
    it(`preserves byte-for-byte identity for ${fx.filename}`, async () => {
      const { header, layerA } = await buildLosslessArchive(fx.bytes, {
        filename: fx.filename,
        mimeType: fx.mimeType,
      });
      const pkg = assemblePackage(header, layerA, makeLayerB(fx.category));
      const json = serializePackage(pkg, 'json');
      const parsed = parsePackageText(json);
      expect(parsed.pkg).not.toBeNull();
      const restored = await verifyAndRestore(parsed.pkg!, 'json');
      expect(restored.report.valid).toBe(true);
      expect(restored.report.wholeFileMatch).toBe(true);
      expect(restored.bytes).toEqual(fx.bytes);
      expect(new Uint8Array(toArrayBuffer(restored.bytes!))).toEqual(fx.bytes);
    });
  }
});

describe('Universal importer (28 diverse inputs & foreign AI JSON shapes)', () => {
  const cases: Array<{ name: string; input: string; expectedExt?: string; expectNoPayload?: boolean }> = [
    // 1. Raw SVG
    { name: 'raw SVG', input: SVG_SOURCE, expectedExt: 'svg' },
    // 2. Raw HTML
    { name: 'raw HTML', input: '<!DOCTYPE html><html><body><h1>Hi</h1></body></html>', expectedExt: 'html' },
    // 3. Raw XML
    { name: 'raw XML', input: '<?xml version="1.0"?><root><item>1</item></root>', expectedExt: 'xml' },
    // 4. Raw CSS
    { name: 'raw CSS', input: '.card { display: flex; gap: 8px; border-radius: 12px; color: #111; }', expectedExt: 'css' },
    // 5. Raw TypeScript
    { name: 'raw TypeScript', input: 'export interface User { id: string; name: string; }\nexport const greet = (u: User): string => `Hi ${u.name}`;', expectedExt: 'ts' },
    // 6. Raw JavaScript
    { name: 'raw JavaScript', input: 'function add(a, b) { return a + b; }\nmodule.exports = { add };', expectedExt: 'js' },
    // 7. Raw CSV
    { name: 'raw CSV', input: 'name,role,score\nAda,Engineer,98\nLin,Designer,95\n', expectedExt: 'csv' },
    // 8. Raw TSV
    { name: 'raw TSV', input: 'id\tname\tstatus\n1\tAlpha\tok\n2\tBeta\tpending\n', expectedExt: 'tsv' },
    // 9. Raw SRT subtitle
    { name: 'raw SRT', input: '1\n00:00:00,000 --> 00:00:02,500\nWelcome to TextVault.\n', expectedExt: 'srt' },
    // 10. Raw WebVTT subtitle
    { name: 'raw WebVTT', input: 'WEBVTT\n\n00:00.000 --> 00:02.000\nHello world.\n', expectedExt: 'vtt' },
    // 11. Raw ICS calendar
    { name: 'raw ICS', input: 'BEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nSUMMARY:Launch\nEND:VEVENT\nEND:VCALENDAR', expectedExt: 'ics' },
    // 12. Raw VCF vCard
    { name: 'raw VCF', input: 'BEGIN:VCARD\nVERSION:3.0\nFN:Ada Lovelace\nEMAIL:ada@example.com\nEND:VCARD', expectedExt: 'vcf' },
    // 13. Raw LaTeX
    { name: 'raw LaTeX', input: '\\documentclass{article}\n\\begin{document}\nHello \\LaTeX!\n\\end{document}', expectedExt: 'tex' },
    // 14. Raw Markdown
    { name: 'raw Markdown', input: '# Project Plan\n\n- Step 1\n- Step 2\n', expectedExt: 'md' },
    // 15. Data URL PNG
    { name: 'data URL PNG', input: `data:image/png;base64,${PNG_B64}`, expectedExt: 'png' },
    // 16. Data URL SVG (percent-encoded)
    { name: 'data URL SVG', input: `data:image/svg+xml,${encodeURIComponent(SVG_SOURCE)}`, expectedExt: 'svg' },
    // 17. Raw URL-safe Base64 PNG (unpadded)
    {
      name: 'URL-safe unpadded Base64 PNG',
      input: PNG_B64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
      expectedExt: 'png',
    },
    // 18. OpenAI image wrapper b64_json
    {
      name: 'OpenAI b64_json image JSON',
      input: JSON.stringify({ created: 1700000000, data: [{ b64_json: PNG_B64, revised_prompt: 'dot' }] }),
      expectedExt: 'png',
    },
    // 19. OpenAI image_url wrapper
    {
      name: 'OpenAI image_url data URL JSON',
      input: JSON.stringify({ image_url: { url: `data:image/png;base64,${PNG_B64}` } }),
      expectedExt: 'png',
    },
    // 20. Gemini inline_data wrapper
    {
      name: 'Gemini inline_data PNG JSON',
      input: JSON.stringify({
        candidates: [{ content: { parts: [{ inline_data: { mime_type: 'image/png', data: PNG_B64 } }] } }],
      }),
      expectedExt: 'png',
    },
    // 21. Claude base64 source block
    {
      name: 'Claude source.base64 PDF JSON',
      input: JSON.stringify({
        content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: PDF_B64 } }],
      }),
      expectedExt: 'pdf',
    },
    // 22. Audio JSON wrapper
    {
      name: 'Audio JSON wrapper',
      input: JSON.stringify({ filename: 'voice.mp3', mimeType: 'audio/mpeg', audio: MP3_B64 }),
      expectedExt: 'mp3',
    },
    // 23. SVG JSON wrapper with prose & trailing comma
    {
      name: 'SVG JSON wrapped in prose + smart quotes + trailing comma',
      input: `\uFEFFHere is the generated icon:\n\`\`\`json\n{\n  “filename”: “badge.svg”,\n  “svg”: ${JSON.stringify(SVG_SOURCE)},\n}\n\`\`\`\nEnjoy!`,
      expectedExt: 'svg',
    },
    // 24. Remote URL inside JSON
    {
      name: 'Remote URL JSON',
      input: JSON.stringify({ filename: 'hero.png', url: 'https://example.com/hero.png' }),
      expectedExt: 'png',
    },
    // 25. Mixed chat prose with fenced code block
    {
      name: 'Mixed prose with fenced python block',
      input: 'Sure! Here is a script:\n\n```python\ndef fib(n):\n    return n if n < 2 else fib(n-1) + fib(n-2)\n```\nLet me know if you need edits.',
      expectedExt: 'py',
    },
    // 26. Nested array with HTML payload
    {
      name: 'Nested array HTML payload',
      input: JSON.stringify({ results: [{ html: '<!DOCTYPE html><html><body>OK</body></html>', filename: 'page.html' }] }),
      expectedExt: 'html',
    },
    // 27. Layer B-only JSON
    {
      name: 'Layer B-only JSON',
      input: JSON.stringify({
        layerB: {
          type: 'extracted-content',
          category: 'text',
          summary: 'Meeting recap',
          extractedAt: '2026-12-19T00:00:00.000Z',
          aiEnhanced: false,
          details: { fullText: 'Agenda items for Q1 launch.' },
        },
      }),
    },
    // 28. Generic JSON with no recognized file payload -> offers field picker
    {
      name: 'Generic JSON without payload keys',
      input: JSON.stringify({ title: 'Report', summary: 'Quarterly overview', author: 'Team' }),
      expectNoPayload: true,
    },
  ];

  for (const tc of cases) {
    it(`handles: ${tc.name}`, () => {
      const res = detectImportCandidates(tc.input);
      if (tc.expectNoPayload) {
        expect(res.candidates.length).toBeGreaterThanOrEqual(0);
        // Either detected as raw JSON file OR no-payload with field picker options
        expect(res.jsonFields.length).toBeGreaterThan(0);
        return;
      }
      expect(res.status).toBe('detected');
      expect(res.candidates.length).toBeGreaterThan(0);
      if (tc.expectedExt) {
        const hasExt = res.candidates.some((c) => c.extension.toLowerCase() === tc.expectedExt);
        expect(hasExt, `expected ext .${tc.expectedExt}, got ${res.candidates.map((c) => c.extension).join(',')}`).toBe(true);
      }
    });
  }

  it('builds a valid candidate from manual JSON field picker', () => {
    const field = { path: '$.customPayload', preview: SVG_SOURCE.slice(0, 20), length: SVG_SOURCE.length, value: SVG_SOURCE };
    const cand = candidateFromJsonField(field);
    expect(cand.extension).toBe('svg');
    expect(cand.bytes).not.toBeNull();
    expect(new TextDecoder().decode(cand.bytes!)).toContain('<svg');
  });
});

describe('Multi-part QR splitter & reassembler', () => {
  it('encodes short payloads as a single TV1/1 part', () => {
    const split = splitIntoQrParts('hello world');
    expect(split.partCount).toBe(1);
    expect(split.tooLarge).toBe(false);
    expect(split.parts).toEqual(['TV1/1:hello world']);
  });

  it('splits large payloads and reassembles out-of-order / duplicate frames', () => {
    const text = 'A'.repeat(MULTI_QR_PART_CHARS * 3 + 200);
    const split = splitIntoQrParts(text);
    expect(split.partCount).toBe(4);
    expect(split.tooLarge).toBe(false);

    const parsed1 = parseQrPart(split.parts[0]);
    expect(parsed1?.index).toBe(1);
    expect(parsed1?.total).toBe(4);

    // Feed out of order with duplicate part #1
    const partial = reassembleQrParts([split.parts[2], split.parts[0], split.parts[0]]);
    expect(partial.complete).toBe(false);
    expect(partial.missingIndices).toEqual([2, 4]);

    const complete = reassembleQrParts([split.parts[3], split.parts[1], split.parts[0], split.parts[2], split.parts[1]]);
    expect(complete.complete).toBe(true);
    expect(complete.missingIndices).toEqual([]);
    expect(complete.assembledText).toBe(text);
  });

  it('flags tooLarge when payload exceeds MAX_QR_PARTS', () => {
    const huge = 'X'.repeat(MULTI_QR_PART_CHARS * (MAX_QR_PARTS + 2));
    const split = splitIntoQrParts(huge);
    expect(split.tooLarge).toBe(true);
    expect(split.partCount).toBeGreaterThan(MAX_QR_PARTS);
  });
});

describe('UTF-8 & gzip share link encoding', () => {
  it('round-trips Unicode, emoji, and structured JSON without deprecated escape/unescape', () => {
    const sample = JSON.stringify({ note: 'Café 🔒 日本語 — naïve résumé', repeated: 'TextVault '.repeat(80) });
    const rawEnc = utf8ToBase64Url(sample);
    expect(base64UrlToUtf8(rawEnc)).toBe(sample);

    const packed = encodeSharePayload(sample);
    expect(packed.encoded.startsWith('z.')).toBe(true);
    expect(packed.compressedBytes).toBeLessThan(packed.originalBytes);
    expect(decodeSharePayload(packed.encoded)).toBe(sample);
  });
});

describe('SVG tools', () => {
  it('minifies and pretty-prints SVG while preserving markup', () => {
    const pretty = prettyPrintSvg(SVG_SOURCE);
    expect(pretty).toContain('\n');
    const mini = minifySvg(pretty);
    expect(mini).not.toContain('\n');
    expect(mini).toContain('<rect');
  });

  it('wraps raster image bytes into an SVG data-URL wrapper', () => {
    const wrapped = wrapImageInSvg(PNG_1X1, 'image/png', 64, 64);
    expect(wrapped).toContain('<svg');
    expect(wrapped).toContain('data:image/png;base64,');
    expect(wrapped).toContain('<image');
  });
});
