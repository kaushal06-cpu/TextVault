import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import JSZip from 'jszip';
import type {
  AudioExtractedContent,
  DocumentExtractedContent,
  ImageExtractedContent,
  VaultPackage,
  VideoExtractedContent,
} from '../types/vault';

export type RebuildTarget = 'pdf' | 'docx' | 'srt' | 'csv' | 'markdown' | 'txt';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapText(text: string, maxChars: number): string[] {
  const output: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    if (!para.trim()) {
      output.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let line = '';
    for (const word of words) {
      if ((line + ' ' + word).trim().length > maxChars) {
        if (line) output.push(line);
        line = word.slice(0, maxChars);
      } else {
        line = (line + ' ' + word).trim();
      }
    }
    if (line) output.push(line);
  }
  return output;
}

function collectReadableBody(pkg: VaultPackage): string {
  const lines: string[] = [];
  const d = pkg.layerB.details as Partial<
    ImageExtractedContent & VideoExtractedContent & AudioExtractedContent & DocumentExtractedContent
  >;

  lines.push(`Summary: ${pkg.layerB.summary}`);
  lines.push('');

  if (d.sceneDescription) {
    lines.push('Scene Description:');
    lines.push(d.sceneDescription);
    lines.push('');
  }
  if (d.ocrText) {
    lines.push('Extracted OCR Text:');
    lines.push(d.ocrText);
    lines.push('');
  }
  if (d.detectedObjects?.length) {
    lines.push(`Detected Objects: ${d.detectedObjects.map((o) => `${o.label} (${o.count})`).join(', ')}`);
  }
  if (typeof d.faceCount === 'number') {
    lines.push(`Detected Faces (count only): ${d.faceCount}`);
  }
  if (d.dominantColors?.length) {
    lines.push(`Dominant Colors: ${d.dominantColors.map((c) => `${c.hex} (${c.percentage}%)`).join(', ')}`);
  }
  if (d.exif && Object.keys(d.exif).length > 0) {
    lines.push('');
    lines.push('EXIF Metadata:');
    Object.entries(d.exif)
      .slice(0, 24)
      .forEach(([k, v]) => lines.push(`- ${k}: ${v}`));
  }
  if (d.transcript?.length) {
    lines.push('');
    lines.push('Transcript:');
    d.transcript.forEach((seg) => lines.push(`[${seg.timestamp}] ${seg.text}`));
  }
  if (d.keyframes?.length) {
    lines.push('');
    lines.push('Keyframe Descriptions:');
    d.keyframes.forEach((kf) => lines.push(`[${kf.timestamp}] ${kf.description}`));
  }
  if (d.headings?.length) {
    lines.push('');
    lines.push('Headings:');
    d.headings.forEach((h) => lines.push(`- ${h}`));
  }
  if (d.text) {
    lines.push('');
    lines.push('Extracted Content:');
    lines.push(d.text);
  }
  if (d.tables?.length) {
    lines.push('');
    for (const tbl of d.tables) {
      lines.push(`Table: ${tbl.sheetOrTitle}`);
      lines.push(tbl.headers.join(' | '));
      tbl.rows.slice(0, 25).forEach((r) => lines.push(r.join(' | ')));
      lines.push('');
    }
  }
  if (lines.join('').trim().length < 40) {
    lines.push(JSON.stringify(pkg.layerB.details, null, 2));
  }
  return lines.join('\n');
}

function sanitizePdfText(input: string): string {
  // Standard PDF WinAnsi fonts only support Latin-1 printable characters safely
  return input.replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ');
}

export async function rebuildFromLayerB(
  pkg: VaultPackage,
  target: RebuildTarget,
): Promise<{ bytes: Uint8Array; filename: string; mimeType: string; note: string }> {
  const baseName = (pkg.header.filename || 'rebuilt').replace(/\.[^.]+$/, '');
  const note = `Approximation rebuilt from Layer B extracted content only (not a byte-identical copy of ${pkg.header.filename}).`;
  const body = collectReadableBody(pkg);

  if (target === 'srt') {
    const d = pkg.layerB.details as Partial<AudioExtractedContent & VideoExtractedContent>;
    const segments = d.subtitles?.length
      ? d.subtitles
      : (d.transcript || []).map((t, i) => ({
          start: t.timestamp.includes(',') ? t.timestamp : `00:${String(Math.floor(i * 4 / 60)).padStart(2, '0')}:${String((i * 4) % 60).padStart(2, '0')},000`,
          end: `00:${String(Math.floor((i * 4 + 3) / 60)).padStart(2, '0')}:${String((i * 4 + 3) % 60).padStart(2, '0')},500`,
          text: t.text,
        }));
    const srtContent =
      segments.length > 0
        ? segments.map((s, idx) => `${idx + 1}\n${s.start} --> ${s.end}\n${s.text}\n`).join('\n')
        : `1\n00:00:00,000 --> 00:00:05,000\n${pkg.layerB.summary}\n`;
    return {
      bytes: new TextEncoder().encode(srtContent),
      filename: `${baseName}.approx.srt`,
      mimeType: 'application/x-subrip',
      note,
    };
  }

  if (target === 'csv') {
    const d = pkg.layerB.details as Partial<DocumentExtractedContent>;
    const firstTable = d.tables?.[0];
    const escapeCell = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const csv = firstTable
      ? [firstTable.headers.map(escapeCell).join(','), ...firstTable.rows.map((r) => r.map(escapeCell).join(','))].join('\n')
      : `"Field","Value"\n"Filename",${escapeCell(pkg.header.filename)}\n"Summary",${escapeCell(pkg.layerB.summary)}`;
    return {
      bytes: new TextEncoder().encode(csv),
      filename: `${baseName}.approx.csv`,
      mimeType: 'text/csv',
      note,
    };
  }

  if (target === 'markdown') {
    const md = `# ${pkg.header.filename} (Approximation)\n\n> **Note**: ${note}\n\n${body}`;
    return {
      bytes: new TextEncoder().encode(md),
      filename: `${baseName}.approx.md`,
      mimeType: 'text/markdown',
      note,
    };
  }

  if (target === 'txt') {
    const txt = `${pkg.header.filename} [APPROXIMATION]\n${note}\n\n${body}`;
    return {
      bytes: new TextEncoder().encode(txt),
      filename: `${baseName}.approx.txt`,
      mimeType: 'text/plain',
      note,
    };
  }

  if (target === 'docx') {
    const zip = new JSZip();
    const paras = [`[APPROXIMATION] ${note}`, '', ...body.split(/\r?\n/)];
    const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p><w:r><w:rPr><w:b/><w:sz w:val="32"/></w:rPr><w:t>${escapeXml(pkg.header.filename)} (Rebuilt Approximation)</w:t></w:r></w:p>
    ${paras.map((p) => `<w:p><w:r><w:t xml:space="preserve">${escapeXml(p)}</w:t></w:r></w:p>`).join('\n    ')}
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr>
  </w:body>
</w:document>`;
    zip.file(
      '[Content_Types].xml',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`,
    );
    zip.file(
      '_rels/.rels',
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`,
    );
    zip.file('word/document.xml', docXml);
    const bytes = await zip.generateAsync({ type: 'uint8array' });
    return {
      bytes,
      filename: `${baseName}.approx.docx`,
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      note,
    };
  }

  // Default: PDF generation using pdf-lib
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const pageSize: [number, number] = [612, 792];
  let page = doc.addPage(pageSize);
  let y = 740;

  page.drawText(sanitizePdfText(pkg.header.filename), {
    x: 48,
    y,
    size: 18,
    font: bold,
    color: rgb(0.08, 0.1, 0.16),
  });
  y -= 20;
  page.drawText(sanitizePdfText('APPROXIMATION REBUILT FROM LAYER B CONTENT (NOT EXACT ORIGINAL)'), {
    x: 48,
    y,
    size: 8.5,
    font: bold,
    color: rgb(0.72, 0.35, 0.05),
  });
  y -= 24;

  const lines = wrapText(sanitizePdfText(body), 86);
  for (const line of lines) {
    if (y < 54) {
      page = doc.addPage(pageSize);
      y = 744;
    }
    if (line.length > 0) {
      page.drawText(line, { x: 48, y, size: 10, font, color: rgb(0.15, 0.18, 0.25) });
    }
    y -= 14;
  }
  const bytes = await doc.save();
  return {
    bytes,
    filename: `${baseName}.approx.pdf`,
    mimeType: 'application/pdf',
    note,
  };
}
