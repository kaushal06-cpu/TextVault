import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import JSZip from 'jszip';

export interface SampleSpec {
  id: string;
  label: string;
  filename: string;
  subtitle: string;
}

export const SAMPLE_SPECS: SampleSpec[] = [
  { id: 'image', label: 'Image (PNG)', filename: 'vault-specimen.png', subtitle: 'Gradient artwork' },
  { id: 'pdf', label: 'PDF Report', filename: 'archival-brief.pdf', subtitle: '1-page document' },
  { id: 'csv', label: 'Spreadsheet', filename: 'inventory-q4.csv', subtitle: 'Structured rows' },
  { id: 'audio', label: 'Audio (WAV)', filename: 'chime-440hz.wav', subtitle: 'Playable tone' },
  { id: 'zip', label: 'ZIP Bundle', filename: 'starter-kit.zip', subtitle: 'Multi-file archive' },
  { id: 'unknown', label: 'Unknown Binary', filename: 'telemetry.tvb', subtitle: 'Custom format' },
];

async function generateSamplePng(): Promise<File> {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 400;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 640, 400);
  grad.addColorStop(0, '#1e1b4b');
  grad.addColorStop(0.55, '#4338ca');
  grad.addColorStop(1, '#0d9488');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 640, 400);

  // Subtle architectural grid
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.lineWidth = 1;
  for (let x = 40; x < 640; x += 40) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 400);
    ctx.stroke();
  }
  for (let y = 40; y < 400; y += 40) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(640, y);
    ctx.stroke();
  }

  // Focal geometric prism
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.beginPath();
  ctx.arc(460, 195, 110, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = '600 38px Georgia, serif';
  ctx.fillText('TextVault', 52, 190);
  ctx.fillStyle = 'rgba(226,232,240,0.9)';
  ctx.font = '400 16px sans-serif';
  ctx.fillText('Lossless PNG specimen · SHA-256 verifiable', 52, 228);

  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
  return new File([blob], 'vault-specimen.png', { type: 'image/png', lastModified: Date.now() });
}

async function generateSamplePdf(): Promise<File> {
  const doc = await PDFDocument.create();
  doc.setTitle('TextVault Archival Brief');
  doc.setAuthor('TextVault Engine');
  doc.setSubject('Round-trip verification specimen');
  const page = doc.addPage([612, 792]);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const reg = await doc.embedFont(StandardFonts.Helvetica);

  page.drawText('TextVault Archival Brief', { x: 56, y: 710, size: 22, font: bold, color: rgb(0.1, 0.12, 0.22) });
  page.drawText('Two-Layer Lossless File-to-Text Specification', { x: 56, y: 682, size: 12, font: reg, color: rgb(0.3, 0.35, 0.5) });
  page.drawText('Layer A stores gzip-compressed Base64 chunks with per-chunk SHA-256 hashes.', { x: 56, y: 632, size: 11, font: reg });
  page.drawText('Layer B stores readable metadata, structure, tables, and extracted content.', { x: 56, y: 612, size: 11, font: reg });
  page.drawText('Reference: https://example.com/textvault-spec', { x: 56, y: 572, size: 10, font: reg, color: rgb(0.26, 0.22, 0.79) });

  const bytes = await doc.save();
  return new File([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], 'archival-brief.pdf', {
    type: 'application/pdf',
    lastModified: Date.now(),
  });
}

function generateSampleCsv(): File {
  const csv = [
    'Item,Category,Units,UnitPrice,Warehouse',
    'Archival Binder,Paper,140,12.50,Zurich',
    'Acid-Free Sleeve,Protection,850,0.45,Zurich',
    'Thermal Label Roll,Supplies,64,8.90,Berlin',
    'Cold Storage Box,Hardware,32,42.00,Oslo',
    'Checksum Logbook,Paper,210,14.25,Berlin',
  ].join('\n');
  return new File([csv], 'inventory-q4.csv', { type: 'text/csv', lastModified: Date.now() });
}

function generateSampleWav(): File {
  const sampleRate = 22050;
  const durationSec = 0.8;
  const numSamples = Math.floor(sampleRate * durationSec);
  const buffer = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, numSamples * 2, true);

  for (let i = 0; i < numSamples; i += 1) {
    const t = i / sampleRate;
    const env = Math.min(1, t * 20) * Math.max(0, 1 - t / durationSec);
    const sample = Math.sin(2 * Math.PI * 440 * t) * 0.35 * env + Math.sin(2 * Math.PI * 660 * t) * 0.15 * env;
    view.setInt16(44 + i * 2, Math.round(sample * 32767), true);
  }
  return new File([buffer], 'chime-440hz.wav', { type: 'audio/wav', lastModified: Date.now() });
}

async function generateSampleZip(): Promise<File> {
  const zip = new JSZip();
  zip.file('README.txt', 'TextVault bundled specimen archive.\nContains nested folders and metadata.');
  zip.file('config/vault.json', JSON.stringify({ compression: 'gzip', checksum: 'sha256' }, null, 2));
  zip.file('notes/checklist.md', '# Checklist\n- Verify Layer A\n- Inspect Layer B\n');
  const bytes = await zip.generateAsync({ type: 'uint8array' });
  return new File([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], 'starter-kit.zip', {
    type: 'application/zip',
    lastModified: Date.now(),
  });
}

function generateSampleUnknown(): File {
  const header = new TextEncoder().encode('TVB1\x00\x01TEXTVAULT_CUSTOM_BINARY\x00SENSOR_ALPHA_2026\x00CALIBRATED_OK\x00');
  const tail = new Uint8Array(192);
  for (let i = 0; i < tail.length; i += 1) tail[i] = (i * 53 + 17) % 256;
  const combined = new Uint8Array(header.length + tail.length);
  combined.set(header, 0);
  combined.set(tail, header.length);
  return new File([combined], 'telemetry.tvb', { type: 'application/octet-stream', lastModified: Date.now() });
}

export async function createSampleFile(id: string): Promise<File> {
  switch (id) {
    case 'image':
      return generateSamplePng();
    case 'pdf':
      return generateSamplePdf();
    case 'csv':
      return generateSampleCsv();
    case 'audio':
      return generateSampleWav();
    case 'zip':
      return generateSampleZip();
    default:
      return generateSampleUnknown();
  }
}
