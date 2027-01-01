/**
 * Client-side PDF generator for exported AI conversations.
 * Produces a real downloadable .pdf file using pdf-lib without relying on window.print().
 */

export interface ChatPdfAttachment {
  name: string;
  kind: string;
  sizeBytes?: number;
  url?: string;
  local?: boolean;
  bytes?: Uint8Array;
  mimeType?: string;
}

export interface ChatPdfMessage {
  role: string;
  text: string;
  attachments?: ChatPdfAttachment[];
}

export interface BuildChatPdfOptions {
  title?: string;
  platform?: string;
  messages: ChatPdfMessage[];
  extraAttachments?: ChatPdfAttachment[];
}

const PAGE_W = 612; // US Letter width (pt)
const PAGE_H = 792; // US Letter height (pt)
const MARGIN_X = 44;
const MARGIN_TOP = 46;
const MARGIN_BOTTOM = 48;
const CONTENT_W = PAGE_W - MARGIN_X * 2;

const BODY_SIZE = 9.5;
const BODY_LINE_H = 13.5;
const SMALL_SIZE = 8;
const SMALL_LINE_H = 11.5;

const formatSize = (bytes?: number) => {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const kindLabel = (kind: string) => {
  switch (kind) {
    case 'image':
      return 'IMG';
    case 'gif':
      return 'GIF';
    case 'video':
      return 'VIDEO';
    case 'audio':
      return 'AUDIO';
    case 'pdf':
      return 'PDF';
    case 'archive':
      return 'ZIP';
    case 'document':
      return 'DOC';
    case 'hidden':
      return 'HIDDEN';
    default:
      return 'FILE';
  }
};

/** Normalize common Unicode punctuation/symbols so WinAnsi Helvetica renders them cleanly. */
function normalizeText(input: string): string {
  return input
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, '  ')
    .replace(/[\u200B-\u200D\uFEFF\uFE0E\uFE0F]/g, '')
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F]/g, ' ')
    .replace(/[\u2018\u2019\u201A\u2032]/g, "'")
    .replace(/[\u201C\u201D\u201E\u2033]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\u2022\u2023\u25AA\u25AB\u25CF\u25E6]/g, '- ')
    .replace(/\u2192/g, '->')
    .replace(/\u2190/g, '<-')
    .replace(/\u2191/g, '^')
    .replace(/\u2193/g, 'v')
    .replace(/[\u2713\u2714]/g, '[ok]')
    .replace(/[\u2715-\u2718]/g, '[x]')
    .replace(/\u2264/g, '<=')
    .replace(/\u2265/g, '>=')
    .replace(/\u2260/g, '!=')
    .replace(/\u2248/g, '~=')
    .replace(/\u221E/g, 'inf')
    .replace(/\u20B9/g, 'Rs.')
    .replace(/[^\S\n]+$/gm, '');
}

/** Fallback ASCII-safe sanitization when canvas rendering is unavailable. */
function stripUnsupportedWinAnsi(
  text: string,
  canEncode: (ch: string) => boolean,
): string {
  let out = '';
  for (const ch of text) {
    out += canEncode(ch) ? ch : '?';
  }
  return out;
}

/** Detect PNG or JPEG by magic bytes so pdf-lib only embeds supported raster images. */
function detectEmbeddableImage(bytes: Uint8Array): 'png' | 'jpeg' | null {
  if (bytes.length >= 8) {
    if (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47
    ) {
      return 'png';
    }
  }
  if (bytes.length >= 3) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return 'jpeg';
    }
  }
  return null;
}

/** Render a line containing non-Latin scripts or emojis to a crisp 2x PNG using system fonts. */
async function renderUnicodeLineToPng(
  text: string,
  maxWidthPt: number,
  fontSizePt: number,
  bold: boolean,
  colorHex: string,
): Promise<{ pngBytes: Uint8Array; widthPt: number; heightPt: number } | null> {
  if (typeof document === 'undefined') return null;
  try {
    const scale = 2;
    const fontPx = fontSizePt * scale;
    const padY = 3 * scale;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    const fontSpec = `${bold ? '600 ' : ''}${fontPx}px system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif`;
    ctx.font = fontSpec;
    const measuredW = Math.ceil(ctx.measureText(text).width) + 4;
    const maxW = Math.max(20, Math.floor(maxWidthPt * scale));
    const widthPx = Math.min(measuredW, maxW);
    const heightPx = Math.ceil(fontPx * 1.35 + padY * 2);

    canvas.width = widthPx;
    canvas.height = heightPx;
    ctx.font = fontSpec;
    ctx.fillStyle = colorHex;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 0, heightPx / 2, maxW);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (!blob) return null;
    const buf = await blob.arrayBuffer();
    return {
      pngBytes: new Uint8Array(buf),
      widthPt: widthPx / scale,
      heightPt: heightPx / scale,
    };
  } catch {
    return null;
  }
}

export async function buildChatPdf({
  title,
  platform,
  messages,
  extraAttachments = [],
}: BuildChatPdfOptions): Promise<Uint8Array> {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');

  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const docTitle = title?.trim() || (platform ? `${platform} chat export` : 'Chat export');
  doc.setTitle(normalizeText(docTitle).slice(0, 200));
  doc.setCreator('TextVault');

  const cInk = rgb(0.09, 0.1, 0.12);
  const cMuted = rgb(0.4, 0.43, 0.47);
  const cBorder = rgb(0.86, 0.86, 0.83);
  const cUserBg = rgb(0.95, 0.96, 0.97);
  const cAccent = rgb(0.14, 0.34, 0.56);
  const cBadgeBg = rgb(0.92, 0.93, 0.94);

  const canEncode = (text: string): boolean => {
    try {
      font.encodeText(text);
      return true;
    } catch {
      return false;
    }
  };

  const canEncodeChar = (ch: string): boolean => {
    try {
      font.encodeText(ch);
      return true;
    } catch {
      return false;
    }
  };

  const safeMeasure = (text: string, size: number, bold: boolean): number => {
    const f = bold ? fontBold : font;
    if (canEncode(text)) {
      return f.widthOfTextAtSize(text, size);
    }
    // Approximate width for lines containing non-WinAnsi chars so wrapping stays balanced.
    return text.length * size * 0.56;
  };

  const wrapParagraph = (
    rawPara: string,
    maxWidth: number,
    size: number,
    bold = false,
  ): string[] => {
    if (!rawPara) return [''];
    const lines: string[] = [];
    const words = rawPara.split(/(\s+)/);
    let current = '';

    const pushHardWrapped = (token: string) => {
      let chunk = '';
      for (const ch of token) {
        const candidate = chunk + ch;
        if (chunk && safeMeasure(candidate, size, bold) > maxWidth) {
          lines.push(chunk);
          chunk = ch;
        } else {
          chunk = candidate;
        }
      }
      if (chunk) current = chunk;
    };

    for (const part of words) {
      if (!part) continue;
      const candidate = current + part;
      if (safeMeasure(candidate, size, bold) <= maxWidth) {
        current = candidate;
      } else if (part.trim() === '') {
        if (current) {
          lines.push(current.trimEnd());
          current = '';
        }
      } else if (!current) {
        pushHardWrapped(part);
      } else {
        lines.push(current.trimEnd());
        current = '';
        if (safeMeasure(part, size, bold) <= maxWidth) {
          current = part;
        } else {
          pushHardWrapped(part);
        }
      }
    }
    if (current.trimEnd()) lines.push(current.trimEnd());
    return lines.length ? lines : [''];
  };

  let page = doc.addPage([PAGE_W, PAGE_H]);
  let y = PAGE_H - MARGIN_TOP;

  const ensureSpace = (neededPt: number) => {
    if (y - neededPt < MARGIN_BOTTOM) {
      page = doc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN_TOP;
    }
  };

  const drawTextLine = async (
    text: string,
    x: number,
    maxWidth: number,
    size: number,
    bold: boolean,
    color: ReturnType<typeof rgb>,
    colorHex: string,
  ) => {
    if (!text) return;
    if (canEncode(text)) {
      page.drawText(text, {
        x,
        y,
        size,
        font: bold ? fontBold : font,
        color,
      });
      return;
    }
    const rendered = await renderUnicodeLineToPng(text, maxWidth, size, bold, colorHex);
    if (rendered) {
      const img = await doc.embedPng(rendered.pngBytes);
      page.drawImage(img, {
        x,
        y: y - size * 0.25,
        width: rendered.widthPt,
        height: rendered.heightPt,
      });
      return;
    }
    const fallback = stripUnsupportedWinAnsi(text, canEncodeChar);
    page.drawText(fallback, {
      x,
      y,
      size,
      font: bold ? fontBold : font,
      color,
    });
  };

  // Document header
  const normTitle = normalizeText(docTitle);
  const titleLines = wrapParagraph(normTitle, CONTENT_W, 15.5, true);
  for (const tl of titleLines) {
    ensureSpace(20);
    await drawTextLine(tl, MARGIN_X, CONTENT_W, 15.5, true, cInk, '#17191f');
    y -= 20;
  }

  const metaParts = [
    platform ? `Source: ${normalizeText(platform)}` : '',
    `${messages.length} message${messages.length === 1 ? '' : 's'}`,
    new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }),
  ].filter(Boolean);
  const metaLine = metaParts.join('  |  ');
  ensureSpace(16);
  await drawTextLine(metaLine, MARGIN_X, CONTENT_W, 8.5, false, cMuted, '#666e78');
  y -= 10;

  page.drawLine({
    start: { x: MARGIN_X, y },
    end: { x: PAGE_W - MARGIN_X, y },
    thickness: 0.75,
    color: cBorder,
  });
  y -= 18;

  const drawAttachmentList = async (atts: ChatPdfAttachment[], indentX: number, maxW: number) => {
    for (const att of atts) {
      const badge = kindLabel(att.kind);
      const sizeStr = formatSize(att.sizeBytes);
      const summary = `[${badge}] ${normalizeText(att.name)}${sizeStr ? ` (${sizeStr})` : ''}${att.local ? ' - attached locally' : ''}`;
      const attLines = wrapParagraph(summary, maxW - 8, SMALL_SIZE, false);
      for (const al of attLines) {
        ensureSpace(SMALL_LINE_H + 2);
        await drawTextLine(al, indentX + 4, maxW - 8, SMALL_SIZE, false, cMuted, '#545b64');
        y -= SMALL_LINE_H;
      }

      if (att.url && /^https:\/\//i.test(att.url)) {
        const urlLines = wrapParagraph(att.url, maxW - 12, 7.2, false);
        for (const ul of urlLines.slice(0, 2)) {
          ensureSpace(10);
          await drawTextLine(ul, indentX + 8, maxW - 12, 7.2, false, cAccent, '#24578f');
          y -= 9.5;
        }
      }

      if (att.bytes && att.bytes.length > 0 && (att.kind === 'image' || att.kind === 'gif')) {
        const imgType = detectEmbeddableImage(att.bytes);
        if (imgType) {
          try {
            const embedded =
              imgType === 'png'
                ? await doc.embedPng(att.bytes)
                : await doc.embedJpg(att.bytes);
            const maxImgW = Math.min(260, maxW - 8);
            const maxImgH = 180;
            const scale = Math.min(
              1,
              maxImgW / embedded.width,
              maxImgH / embedded.height,
            );
            const drawW = embedded.width * scale;
            const drawH = embedded.height * scale;
            ensureSpace(drawH + 10);
            page.drawImage(embedded, {
              x: indentX + 4,
              y: y - drawH,
              width: drawW,
              height: drawH,
            });
            y -= drawH + 8;
          } catch {
            // Skip unreadable image bytes and keep the attachment label above.
          }
        }
      }
      y -= 2;
    }
  };

  // Messages
  const padX = 10;
  const innerW = CONTENT_W - padX * 2;

  for (const msg of messages) {
    const isUser = msg.role.toLowerCase() === 'user' || msg.role.toLowerCase() === 'human';
    const roleText = normalizeText(msg.role || 'message').toUpperCase();

    const paragraphs = normalizeText(msg.text || '').split('\n');
    const wrappedLines: string[] = [];
    for (const p of paragraphs) {
      wrappedLines.push(...wrapParagraph(p, innerW, BODY_SIZE, false));
    }

    ensureSpace(32);

    // Role pill header
    const pillW = Math.min(innerW, Math.max(46, safeMeasure(roleText, 7.5, true) + 12));
    page.drawRectangle({
      x: MARGIN_X,
      y: y - 3,
      width: pillW,
      height: 13,
      color: isUser ? cUserBg : cBadgeBg,
      borderColor: cBorder,
      borderWidth: 0.5,
    });
    await drawTextLine(
      roleText,
      MARGIN_X + 6,
      pillW - 8,
      7.5,
      true,
      isUser ? cAccent : cInk,
      isUser ? '#24578f' : '#17191f',
    );
    y -= 18;

    // Message body lines (flows naturally across pages for long messages)
    for (const line of wrappedLines) {
      ensureSpace(BODY_LINE_H + 2);
      if (isUser) {
        page.drawRectangle({
          x: MARGIN_X,
          y: y - 3.5,
          width: CONTENT_W,
          height: BODY_LINE_H,
          color: cUserBg,
        });
      }
      if (line) {
        await drawTextLine(line, MARGIN_X + padX, innerW, BODY_SIZE, false, cInk, '#17191f');
      }
      y -= BODY_LINE_H;
    }

    if (msg.attachments && msg.attachments.length > 0) {
      y -= 4;
      await drawAttachmentList(msg.attachments, MARGIN_X + padX - 4, innerW);
    }

    y -= 6;
    page.drawLine({
      start: { x: MARGIN_X, y },
      end: { x: PAGE_W - MARGIN_X, y },
      thickness: 0.4,
      color: cBorder,
    });
    y -= 14;
  }

  // Extra local or top-level attachments
  if (extraAttachments.length > 0) {
    ensureSpace(28);
    await drawTextLine(
      'ATTACHED FILES',
      MARGIN_X,
      CONTENT_W,
      8.5,
      true,
      cInk,
      '#17191f',
    );
    y -= 14;
    await drawAttachmentList(extraAttachments, MARGIN_X, CONTENT_W);
  }

  // Footers with page numbering
  const pages = doc.getPages();
  const shortFooter = stripUnsupportedWinAnsi(normTitle, canEncodeChar).slice(0, 65);
  for (let i = 0; i < pages.length; i += 1) {
    const p = pages[i];
    p.drawLine({
      start: { x: MARGIN_X, y: 34 },
      end: { x: PAGE_W - MARGIN_X, y: 34 },
      thickness: 0.4,
      color: cBorder,
    });
    p.drawText(shortFooter, {
      x: MARGIN_X,
      y: 22,
      size: 7.5,
      font,
      color: cMuted,
    });
    const pgLabel = `Page ${i + 1} of ${pages.length}`;
    const pgW = font.widthOfTextAtSize(pgLabel, 7.5);
    p.drawText(pgLabel, {
      x: PAGE_W - MARGIN_X - pgW,
      y: 22,
      size: 7.5,
      font,
      color: cMuted,
    });
  }

  return doc.save();
}
